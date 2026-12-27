import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultConfig } from "../src/config.ts";
import { dial, type ReadyConfig } from "../src/ready.ts";
import { TelnyxClient } from "../src/telnyx.ts";
import { mockTelnyx } from "./mock-telnyx.ts";

const config: ReadyConfig = { ...defaultConfig(), assistantId: "assistant-1", texmlAppId: "app-1", from: "+13125550100", owner: { name: "Ada" } };
const brief = { purpose: "staging", tldr: "Staging needs a reset.", questions: [] };
const grace = { number: "+15559870000", name: "Grace", isOwner: false, listed: true };

async function greetingFor(recording: Record<string, unknown> | undefined): Promise<{ greeting: string; recorded: boolean }> {
  const mock = await mockTelnyx((request) => {
    if (request.path === "/v2/ai/assistants/assistant-1") return { body: { id: "assistant-1", telephony_settings: { recording_settings: recording } } };
    if (request.path === "/v2/texml/ai_calls/app-1") return { body: { data: { call_sid: "v3:call-1" } } };
    return undefined;
  });
  try {
    const record = await dial({ config, client: new TelnyxClient({ apiKey: "k", baseUrl: mock.baseUrl }) }, grace, brief);
    const body = mock.requests.at(-1)?.body as { AIAssistantDynamicVariables: Record<string, string> };
    return { greeting: body.AIAssistantDynamicVariables.call_greeting ?? "", recorded: record.recorded === true };
  } finally {
    await mock.close();
  }
}

describe("dial", () => {
  it("says the call is recorded when Telnyx will record it, including by default", async () => {
    for (const recording of [undefined, {}, { enabled: true }]) {
      const { greeting, recorded } = await greetingFor(recording);
      assert.match(greeting, /This call is recorded\./);
      assert.equal(recorded, true);
    }
  });

  it("says nothing about recording when it is off", async () => {
    const { greeting, recorded } = await greetingFor({ enabled: false });
    assert.doesNotMatch(greeting, /recorded/);
    assert.equal(recorded, false);
  });

  it("does not dial when the voice agent is gone", async () => {
    const mock = await mockTelnyx(() => undefined);
    try {
      await assert.rejects(dial({ config, client: new TelnyxClient({ apiKey: "k", baseUrl: mock.baseUrl }) }, grace, brief), /voice agent no longer exists/);
      assert.ok(!mock.requests.some((request) => request.path.includes("ai_calls")));
    } finally {
      await mock.close();
    }
  });
});
