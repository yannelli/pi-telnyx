import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import type { CallRecord } from "../src/call.ts";
import { configPaths, defaultConfig, type ConfigPaths } from "../src/config.ts";
import type { Ready } from "../src/ready.ts";
import { Runtime } from "../src/runtime.ts";
import { loadStore } from "../src/store.ts";
import { TelnyxClient } from "../src/telnyx.ts";
import { mockTelnyx, type MockTelnyx } from "./mock-telnyx.ts";

let dir: string;
let paths: ConfigPaths;
let mock: MockTelnyx | undefined;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "pi-telnyx-runtime-"));
  paths = configPaths(dir);
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

function record(callId: string): CallRecord {
  return { callId, to: "+15551230000", toName: "Ada", from: "+13125550100", questions: [], startedAt: new Date().toISOString(), transcript: [] };
}

/** Telnyx reporting an answered call that has ended. */
async function endedCall(callId: string): Promise<Ready> {
  mock = await mockTelnyx((request) => {
    if (request.path === `/v2/calls/${callId}`) return { body: { data: { is_alive: false, end_time: new Date().toISOString(), call_duration: 9 } } };
    if (request.path === "/v2/ai/conversations") return { body: { data: [{ id: `conv-${callId}`, created_at: new Date().toISOString(), metadata: { call_control_id: callId } }] } };
    if (request.path.endsWith("/messages")) return { body: { data: [{ role: "user", text: "Hello?", sent_at: new Date().toISOString() }] } };
    if (request.path.endsWith("/quality")) return { body: { data: { ended_at: new Date().toISOString(), end_reason: "other", duration_ms: 9_000 } } };
    if (request.path.endsWith("/actions/hangup")) return { body: { data: { result: "ok" } } };
    return undefined;
  });
  const config = { ...defaultConfig(), assistantId: "assistant-1", texmlAppId: "app-1", from: "+13125550100" };
  return { config, client: new TelnyxClient({ apiKey: "test-key", baseUrl: mock.baseUrl }) };
}

describe("Runtime", () => {
  it("reports and saves a call the user hung up as hung_up", async () => {
    const runtime = new Runtime(paths);
    const ready = await endedCall("hung");
    let hangup: Promise<void> | undefined;
    const finished = await runtime.follow(record("hung"), ready, {
      purpose: "the release",
      background: true,
      hangUpOnAbort: () => false,
      onProgress: () => {
        hangup ??= runtime.hangup("hung");
      },
    });
    await hangup;
    assert.equal(finished.outcome, "hung_up");
    assert.equal((await loadStore(paths)).calls[0]?.record.outcome, "hung_up");
    assert.equal(runtime.live.size, 0);
    await assert.rejects(runtime.hangup("hung"), /already ended/);
  });

  it("reports a call that ended on its own as completed", async () => {
    const runtime = new Runtime(paths);
    const finished = await runtime.follow(record("normal"), await endedCall("normal"), { purpose: "the release", background: true, hangUpOnAbort: () => false });
    assert.equal(finished.outcome, "completed");
  });
});
