import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionToolContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { startClient } from "../../src/native/client.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import { configPaths, defaultConfig, loadConfig, saveApiKey, saveConfig } from "../../src/config.ts";
import { FakeCall } from "../fake-call.ts";
import { mockTelnyx, type MockHandler } from "../mock-telnyx.ts";

const answered: MockHandler = ({ path }) => {
  const now = new Date().toISOString();
  if (path === "/v2/ai/assistants/a1") return { body: { id: "a1" } };
  if (path === "/v2/texml/ai_calls/app") return { body: { data: { call_sid: "c1" } } };
  if (path === "/v2/calls/c1") return { body: { data: { is_alive: false, end_time: now } } };
  if (path === "/v2/ai/conversations") return { body: { data: [{ id: "chat", metadata: { call_control_id: "c1" } }] } };
  if (path.endsWith("/quality")) return { body: { data: { ended_at: now, end_reason: "other" } } };
  if (path.endsWith("/messages")) return { body: { data: [{ role: "user", text: "Ship Friday.", sent_at: now }] } };
};

const ctx = { mode: "tui", hasUI: true };
const params = { to: "+15551230111", purpose: "the release", tldr: "The release is ready." };
const call = { ctx, name: "phone_call", toolCallId: "tool-1", params };

test("pi-rust release archive", { timeout: 30_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pi-telnyx-binary-"));
  const mock = await mockTelnyx(answered);
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  execFileSync("tar", ["-xzf", `dist/pi-telnyx-${process.platform}-${process.arch}.tar.gz`, "-C", dir]);
  const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  const bin = process.platform === "win32" ? "pi-telnyx.exe" : "pi-telnyx";
  assert.deepEqual(manifest.pi, { native: [{ command: bin }] });
  assert.equal(manifest.dependencies, undefined);

  const agentDir = join(dir, "agent");
  const paths = configPaths(agentDir);
  await saveConfig(paths, {
    ...defaultConfig(), baseUrl: mock.baseUrl, assistantId: "a1", texmlAppId: "app",
    from: "+15551230000", owner: { number: "+15551230001" },
  });
  await saveApiKey(paths, "mock-key");
  await writeFile(join(dir, ".env"), "TELNYX_API_KEY=wrong-project-key\n");
  const child = spawn(join(dir, bin), [], {
    cwd: dir, env: { ...process.env, PI_CODING_AGENT_DIR: join(dir, "unused"), TELNYX_API_KEY: undefined },
  });
  const closed = once(child, "close");
  t.signal.addEventListener("abort", () => child.kill(), { once: true });
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  function send(message: object): void {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }
  async function next(expected: string | number) {
    const { done, value } = await lines.next();
    assert.ok(!done, `Missing ${expected}: ${stderr}`);
    const frame = JSON.parse(value);
    assert.equal(frame.jsonrpc, "2.0");
    assert.doesNotMatch(value, /mock-key|wrong-project-key/);
    if (frame.method === "ui.update" && frame.params.surface === "widget:telnyx-live") return next(expected);
    assert.equal(frame.method ?? frame.id, expected, value);
    return frame;
  }

  await t.test("registers the tool, command and renderers", async () => {
    send({ id: 1, method: "initialize", params: { protocolVersion: 1, agentDir, features: ["ui.getTheme"] } });
    const { result } = await next(1);
    assert.equal(result.protocolVersion, 1);
    assert.equal(result.tools.length, 1);
    assert.equal(result.tools[0].name, "phone_call");
    assert.deepEqual(result.tools[0].parameters.required, ["purpose", "tldr"]);
    assert.equal(result.tools[0].executionMode, "sequential");
    assert.equal(result.commands[0].name, "telnyx");
    assert.deepEqual(result.messageRenderers, ["telnyx-call"]);
    send({ method: "initialized" });
    send({ id: 2, method: "event", params: { name: "session_start", ctx } });
    send({ id: (await next("ui.getTheme")).id, result: { fg: {}, dim: [] } });
    send({ id: (await next("keybindings.get")).id, result: { "tui.select.cancel": "escape" } });
    await next(2);
    send({ id: 3, method: "command.complete", params: { name: "telnyx", prefix: "setu" } });
    assert.equal((await next(3)).result[0].value, "setup");
  });

  await t.test("opens the setup wizard and handles input", async () => {
    send({ id: 4, method: "command.run", params: { name: "telnyx", args: "setup", ctx } });
    const panel = await next("ui.custom");
    assert.match(panel.params.lines.join(" "), /pi-telnyx/);
    const { surface } = panel.params;
    send({ method: "ui.resize", params: { surface, width: 42 } });
    for (const line of (await next("ui.update")).params.lines) assert.ok(visibleWidth(line) <= 42);
    send({ method: "ui.key", params: { surface, data: "\x1b" } });
    await next("ui.close");
    send({ id: panel.id, result: { result: null } });
    assert.equal((await next(4)).result, null);
  });

  await t.test("never dials without confirmation or after cancellation", async () => {
    send({ id: 5, method: "tool.execute", params: { ...call, ctx: { mode: "print", hasUI: false } } });
    assert.match((await next(5)).error.message, /confirmation/);
    send({ id: 6, method: "tool.execute", params: call });
    const panel = await next("ui.custom");
    assert.match(panel.params.lines.join(" "), /the release/);
    send({ method: "$/cancelRequest", params: { id: 6 } });
    await next("ui.close");
    send({ id: panel.id, result: { result: null } });
    assert.equal((await next(6)).error.code, -32800);
    assert.equal(mock.requests.length, 0);
  });

  await t.test("reports a background call from the packaged executable", async () => {
    send({ id: 7, method: "tool.execute", params: { ...call, params: { ...params, to: "me", background: true } } });
    assert.equal((await next("ui.setWidget")).params.key, "telnyx-live");
    assert.equal((await next(7)).result.details.background, true);
    assert.equal((await next("ui.setWidget")).params.lines, null);
    const message = await next("session.sendMessage");
    assert.equal(message.params.triggerTurn, true);
    assert.equal(message.params.details.record.outcome, "completed");
    assert.match(message.params.content, /Ship Friday/);
    assert.ok(mock.requests.every((req) => req.authorization === "Bearer mock-key"));
    assert.equal(mock.requests.filter((req) => req.method === "POST").length, 1);
  });

  send({ id: 8, method: "event", params: { name: "session_shutdown", ctx } });
  assert.equal((await next("ui.setWidget")).params.lines, null);
  await next(8);
  send({ id: 9, method: "shutdown" });
  assert.equal((await next(9)).result, null);
  send({ method: "exit" });
  assert.equal((await closed)[0], 0, stderr);
  assert.equal(stderr, "");

  await t.test("the source loader forwards commands, progress and results to pi", async () => {
    const notices: string[] = [];
    const ui: Pick<ExtensionUIContext, "setStatus" | "notify"> = {
      setStatus() {},
      notify(message) { notices.push(message); },
    };
    const context = { mode: "rpc", hasUI: true, cwd: dir, ui: ui as ExtensionUIContext } as ExtensionCommandContext & ExtensionToolContext;
    const savedKey = process.env.TELNYX_API_KEY;
    delete process.env.TELNYX_API_KEY;
    t.after(() => { if (savedKey !== undefined) process.env.TELNYX_API_KEY = savedKey; });
    const client = await startClient(join(dir, bin), agentDir, {} as ExtensionAPI, context, t.signal, async () => assert.fail("Unexpected phone_reply registration"));
    try {
      await client.command("hangup", context);
      assert.deepEqual(notices, ["No calls in progress."]);
      const updates: string[] = [];
      const result = await client.execute("t1", { ...params, to: "me" }, undefined, (partial) => {
        updates.push(JSON.stringify(partial.content));
      }, context);
      assert.ok(updates.length > 0);
      assert.match(JSON.stringify(result.content), /Ship Friday/);

      await saveConfig(paths, {
        ...await loadConfig(paths), discloseAI: false, announceRecording: false, contacts: { Grace: params.to },
      });
      await client.execute("t2", { ...params, to: "Grace" }, undefined, undefined, context);
      const sent = mock.requests.filter((request) => request.path === "/v2/texml/ai_calls/app").at(-1);
      const body = sent?.body as { AIAssistantDynamicVariables: { call_greeting: string } };
      assert.equal(body.AIAssistantDynamicVariables.call_greeting, "Hi Grace, this is Pi calling about the release. Do you have a minute?");
    } finally {
      await client.stop();
    }
    assert.ok(client.closed);
  });

  await t.test("the binary keeps a live call open for phone_reply", async () => {
    const call = new FakeCall();
    const live = await call.serve();
    const context = { mode: "print", hasUI: false, cwd: dir, ui: {} } as ExtensionToolContext;
    const registrations: boolean[] = [];
    try {
      await saveConfig(paths, {
        ...defaultConfig(), askPi: true, baseUrl: live.baseUrl, assistantId: "assistant-1", texmlAppId: "app-1",
        from: "+15551230000", owner: { number: "+15551230001" },
      });
      const client = await startClient(join(dir, bin), agentDir, {} as ExtensionAPI, context, t.signal, async (on) => {
        registrations.push(on);
      });
      try {
        assert.deepEqual(registrations, [true]);
        call.asks("question", "When do we ship?");
        const result = await client.execute("c", { ...params, to: "me" }, undefined, undefined, context);
        assert.equal(result.details.question, "When do we ship?");
        const reply = client.reply("r", { call_id: "v3:call", message: "Friday." }, undefined, undefined, context);
        call.messages.push({ role: "user", text: "Perfect.", sent_at: new Date().toISOString() });
        call.ended = true;
        assert.match(JSON.stringify((await reply).content), /Perfect/);
        assert.ok(live.requests.some((r) => r.path.endsWith("/ai_assistant_add_messages") && JSON.stringify(r.body).includes("Friday.")));
        await client.agentEnd(false, context);
      } finally {
        await client.stop();
      }
    } finally {
      await live.close();
    }
  });
});
