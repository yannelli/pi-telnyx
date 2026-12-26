import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { CallRecord } from "../src/call.ts";
import { ConfigError, configPaths, type ConfigPaths } from "../src/config.ts";
import { HISTORY_LIMIT, forgetCalls, loadStore, markWelcomed, rememberCall } from "../src/store.ts";

let dir: string;
let paths: ConfigPaths;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "pi-telnyx-store-"));
  paths = configPaths(dir);
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

function record(callId: string): CallRecord {
  return { callId, to: "+15551230000", from: "+13125550100", questions: [], startedAt: new Date().toISOString(), transcript: [] };
}

describe("store", () => {
  it("starts empty", async () => {
    assert.deepEqual(await loadStore(configPaths(join(dir, "none"))), { welcomed: false, calls: [] });
  });

  it("keeps calls newest first, without duplicates, up to the limit", async () => {
    await rememberCall(paths, { record: record("a"), purpose: "first" });
    await rememberCall(paths, { record: record("b"), purpose: "second" });
    await rememberCall(paths, { record: record("a"), purpose: "first, again" });
    const store = await loadStore(paths);
    assert.deepEqual(store.calls.map((entry) => entry.purpose), ["first, again", "second"]);

    for (let index = 0; index < HISTORY_LIMIT + 5; index++) await rememberCall(paths, { record: record(`n${index}`), purpose: "bulk" });
    assert.equal((await loadStore(paths)).calls.length, HISTORY_LIMIT);
    if (process.platform !== "win32") assert.equal((await stat(paths.state)).mode & 0o777, 0o600);
  });

  it("does not lose a call when two end together", async () => {
    await forgetCalls(paths);
    await Promise.all([rememberCall(paths, { record: record("x"), purpose: "x" }), rememberCall(paths, { record: record("y"), purpose: "y" })]);
    assert.deepEqual((await loadStore(paths)).calls.map((entry) => entry.record.callId).sort(), ["x", "y"]);
  });

  it("remembers the welcome and keeps calls", async () => {
    await markWelcomed(paths);
    const store = await loadStore(paths);
    assert.equal(store.welcomed, true);
    assert.equal(store.calls.length, 2);
  });

  it("rejects a state file that is not an object", async () => {
    const broken = configPaths(join(dir, "broken"));
    await mkdir(dirname(broken.state), { recursive: true });
    await writeFile(broken.state, "[]");
    await assert.rejects(loadStore(broken), (error: unknown) => error instanceof ConfigError);
  });
});
