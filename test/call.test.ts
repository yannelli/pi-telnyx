import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { pickConversation, startCall, watchCall, type CallRecord, type Timings } from "../src/call.ts";
import { TelnyxClient, TelnyxError } from "../src/telnyx.ts";
import { mockTelnyx, type MockHandler, type MockTelnyx } from "./mock-telnyx.ts";

const FAST: Partial<Timings> = {
  pollMs: 5,
  answerGraceMs: 200,
  endGraceMs: 40,
  qualityGraceMs: 100,
  deadlineSlackMs: 5_000,
  hangupTimeoutMs: 1_000,
};

const CALL_PATH = "/v2/calls/v3:call-1";
const CONVERSATION = { id: "conv-1", created_at: "2026-12-27T10:00:02Z", metadata: { call_control_id: "v3:call-1" } };
const MESSAGES = {
  data: [
    { role: "user", text: "Yes. Ship it Friday.", sent_at: "2026-12-27T10:00:20Z" },
    { role: "tool", text: '{"ok":true}', sent_at: "2026-12-27T10:00:21Z" },
    { role: "assistant", text: "Hi Ada, it's Pi with a quick update on the release. Got a minute?", sent_at: "2026-12-27T10:00:03Z" },
    { role: "user", text: "Sure, go ahead.", sent_at: "2026-12-27T10:00:06Z" },
  ],
  meta: { total_pages: 1, total_results: 4, page_number: 1, page_size: 100 },
};

let mock: MockTelnyx | undefined;

afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

async function serve(handler: MockHandler): Promise<{ client: TelnyxClient; mock: MockTelnyx }> {
  mock = await mockTelnyx(handler);
  return { client: new TelnyxClient({ apiKey: "test-key", baseUrl: mock.baseUrl }), mock };
}

function newRecord(): CallRecord {
  return {
    callId: "v3:call-1",
    to: "+15551230000",
    toName: "Ada",
    from: "+15550009999",
    questions: ["Ship on Friday?"],
    startedAt: new Date().toISOString(),
    transcript: [],
  };
}

const watch = (client: TelnyxClient, extra: Partial<Parameters<typeof watchCall>[1]> = {}) => ({
  client,
  assistantId: "assistant-1",
  ringSeconds: 0,
  maxMinutes: 1,
  hangUpOnAbort: () => true,
  timings: FAST,
  ...extra,
});

describe("startCall", () => {
  it("dials the assistant with the brief as dynamic variables", async () => {
    const { client, mock } = await serve((request) =>
      request.method === "POST" && request.path === "/v2/texml/ai_calls/app-1"
        ? { body: { data: { call_sid: "v3:call-1", status: "queued", from: "+15550009999", to: "+15551230000" } } }
        : undefined,
    );
    const record = await startCall({
      client,
      assistantId: "assistant-1",
      texmlAppId: "app-1",
      from: "+15550009999",
      to: "+15551230000",
      toName: "Ada",
      questions: ["Ship on Friday?"],
      variables: { call_instructions: "Brief", call_greeting: "Hi Ada" },
      ringSeconds: 25,
      maxMinutes: 7,
      voicemail: true,
    });

    assert.equal(record.callId, "v3:call-1");
    assert.deepEqual(record.transcript, []);
    const [dial] = mock.requests;
    assert.equal(dial?.authorization, "Bearer test-key");
    assert.deepEqual(dial?.body, {
      From: "+15550009999",
      To: "+15551230000",
      AIAssistantId: "assistant-1",
      AIAssistantDynamicVariables: { call_instructions: "Brief", call_greeting: "Hi Ada" },
      TimeLimit: 420,
      Timeout: 25,
      MachineDetection: "Enable",
      AsyncAmd: true,
      DetectionMode: "Premium",
    });
  });

  it("reports Telnyx validation errors", async () => {
    const { client } = await serve(() => ({
      status: 422,
      body: { errors: [{ code: "10004", title: "Missing required parameter", detail: "Can't be blank: From" }] },
    }));
    await assert.rejects(
      client.dialAssistant({
        texmlAppId: "app-1",
        assistantId: "assistant-1",
        from: "",
        to: "+15551230000",
        variables: {},
        timeLimitSecs: 60,
        ringSeconds: 30,
        voicemail: false,
      }),
      (error: unknown) =>
        error instanceof TelnyxError && error.status === 422 && /Missing required parameter: Can't be blank: From/.test(error.message),
    );
  });
});

describe("watchCall", () => {
  it("follows a call from ringing to the end and keeps the transcript in order", async () => {
    let callPolls = 0;
    const { client, mock } = await serve((request) => {
      if (request.path === CALL_PATH) {
        callPolls++;
        return callPolls < 3
          ? { body: { data: { is_alive: true } } }
          : { body: { data: { is_alive: false, end_time: "2026-12-27T10:01:05Z", call_duration: 66 } } };
      }
      if (request.path === "/v2/ai/conversations") return { body: { data: callPolls >= 2 ? [CONVERSATION] : [] } };
      if (request.path === "/v2/ai/conversations/conv-1/messages") return { body: MESSAGES };
      if (request.path === "/v2/ai/conversations/conv-1/quality" && callPolls >= 3) {
        return {
          body: {
            data: { ended_at: "2026-12-27T10:01:05Z", end_reason: "assistant_hangup", duration_ms: 65_000, user_turn_count: 2 },
          },
        };
      }
      return undefined;
    });

    const phases: string[] = [];
    const record = await watchCall(newRecord(), watch(client, { onProgress: (progress) => phases.push(progress.phase) }));

    assert.equal(record.outcome, "completed");
    assert.equal(record.endReason, "assistant_hangup");
    assert.equal(record.durationSecs, 65);
    assert.equal(record.conversationId, "conv-1");
    assert.deepEqual(
      record.transcript.map((line) => `${line.speaker}: ${line.text}`),
      ["agent: Hi Ada, it's Pi with a quick update on the release. Got a minute?", "callee: Sure, go ahead.", "callee: Yes. Ship it Friday."],
    );
    assert.deepEqual([...new Set(phases)], ["dialing", "connected", "ended"]);

    const search = mock.requests.find((request) => request.path === "/v2/ai/conversations");
    assert.equal(search?.query.get("metadata->telnyx_end_user_target"), "eq.+15551230000");
    assert.equal(search?.query.get("metadata->assistant_id"), "eq.assistant-1");
    assert.match(search?.query.get("created_at") ?? "", /^gte\.\d{4}-\d{2}-\d{2}T/);
  });

  it("reports a call that ended before anyone answered", async () => {
    let polls = 0;
    const { client } = await serve((request) => {
      if (request.path === CALL_PATH) {
        polls++;
        if (polls === 1) return { status: 503, body: { errors: [{ title: "Service unavailable" }] } };
        return { body: { data: { is_alive: false, end_time: "2026-12-27T10:00:30Z", call_duration: 0 } } };
      }
      if (request.path === "/v2/ai/conversations") return { body: { data: [] } };
      return undefined;
    });

    const record = await watchCall(newRecord(), watch(client));
    assert.equal(record.outcome, "not_answered");
    assert.equal(record.conversationId, undefined);
  });

  it("gives up waiting for an answer when Telnyx never reports the call", async () => {
    const { client } = await serve((request) =>
      request.path === "/v2/ai/conversations" ? { body: { data: [] } } : undefined,
    );
    const record = await watchCall(newRecord(), watch(client));
    assert.equal(record.outcome, "not_answered");
  });

  it("calls a connected call without a word from the callee no_response", async () => {
    let callPolls = 0;
    const { client } = await serve((request) => {
      if (request.path === CALL_PATH) {
        callPolls++;
        return callPolls < 2
          ? { body: { data: { is_alive: true } } }
          : { body: { data: { is_alive: false, end_time: "2026-12-27T10:00:40Z", call_duration: 20 } } };
      }
      if (request.path === "/v2/ai/conversations") return { body: { data: [CONVERSATION] } };
      if (request.path === "/v2/ai/conversations/conv-1/messages") {
        return { body: { data: [{ role: "assistant", text: "Hi, it's Pi.", sent_at: "2026-12-27T10:00:03Z" }], meta: { total_pages: 1 } } };
      }
      return undefined;
    });
    const record = await watchCall(newRecord(), watch(client));
    assert.equal(record.outcome, "no_response");
    assert.equal(record.durationSecs, 20);
  });

  it("hangs up when the tool call is aborted", async () => {
    const { client, mock } = await serve((request) => {
      if (request.path === CALL_PATH) return { body: { data: { is_alive: true } } };
      if (request.path === "/v2/ai/conversations") return { body: { data: [CONVERSATION] } };
      if (request.path === "/v2/ai/conversations/conv-1/messages") return { body: MESSAGES };
      if (request.path === `${CALL_PATH}/actions/hangup`) return { body: { data: { result: "ok" } } };
      return undefined;
    });

    const controller = new AbortController();
    const record = await watchCall(
      newRecord(),
      watch(client, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (progress.phase === "connected") controller.abort();
        },
      }),
    );

    assert.equal(record.outcome, "hung_up");
    assert.equal(record.warning, undefined);
    assert.equal(record.transcript.length, 3);
    assert.ok(mock.requests.some((request) => request.method === "POST" && request.path === `${CALL_PATH}/actions/hangup`));
  });

  it("stops watching without hanging up for background calls", async () => {
    const { client, mock } = await serve((request) => {
      if (request.path === CALL_PATH) return { body: { data: { is_alive: true } } };
      if (request.path === "/v2/ai/conversations") return { body: { data: [] } };
      return undefined;
    });
    const controller = new AbortController();
    const record = await watchCall(
      newRecord(),
      watch(client, { signal: controller.signal, hangUpOnAbort: () => false, onProgress: () => controller.abort() }),
    );
    assert.equal(record.outcome, "hung_up");
    assert.ok(!mock.requests.some((request) => request.path.endsWith("/actions/hangup")));
  });

  it("fails fast when Telnyx rejects the API key", async () => {
    const { client } = await serve(() => ({ status: 401, body: { errors: [{ code: "10009", title: "Authentication failed" }] } }));
    await assert.rejects(
      watchCall(newRecord(), watch(client)),
      (error: unknown) => error instanceof TelnyxError && error.status === 401,
    );
  });
});

describe("TelnyxClient", () => {
  it("reads every page of messages", async () => {
    const { client, mock } = await serve((request) => {
      if (request.path !== "/v2/ai/conversations/conv-1/messages") return undefined;
      const page = Number(request.query.get("page[number]"));
      return {
        body: {
          data: [{ role: "assistant", text: `page ${page}`, sent_at: `2026-12-27T10:00:0${page}Z` }],
          meta: { total_pages: 2, page_number: page, page_size: 100, total_results: 2 },
        },
      };
    });
    const messages = await client.listMessages("conv-1");
    assert.deepEqual(messages.map((message) => message.text), ["page 1", "page 2"]);
    assert.equal(mock.requests.length, 2);
  });

  it("treats a hangup on an ended call as done", async () => {
    const { client } = await serve(() => ({ status: 422, body: { errors: [{ code: "90018", title: "Call has already ended" }] } }));
    await client.hangup("v3:call-1");
  });
});

describe("pickConversation", () => {
  const tagged = (id: string, call_control_id?: string) => ({ id, metadata: call_control_id ? { call_control_id } : {} }) as Parameters<typeof pickConversation>[0][number];

  it("never takes the conversation of another call to the same number", () => {
    assert.equal(pickConversation([tagged("b", "v3:b")], "v3:a"), undefined);
    assert.equal(pickConversation([tagged("b", "v3:b"), tagged("a", "v3:a")], "v3:a")?.id, "a");
  });

  it("falls back when the tag is missing or cannot be compared", () => {
    assert.equal(pickConversation([tagged("untagged")], "v3:a")?.id, "untagged");
    assert.equal(pickConversation([tagged("other", "5f1c-uuid")], "v3:a")?.id, "other");
  });
});
