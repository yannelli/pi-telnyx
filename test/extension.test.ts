import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionUIContext, RegisteredCommand } from "@earendil-works/pi-coding-agent";
import telnyx from "../src/index.ts";
import manifest from "../package.json" with { type: "json" };

const saved = { PI_OFFLINE: process.env.PI_OFFLINE, PI_TELNYX_RUNTIME: process.env.PI_TELNYX_RUNTIME };
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pi-telnyx-loader-"));
  delete process.env.PI_OFFLINE;
  delete process.env.PI_TELNYX_RUNTIME;
});

afterEach(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(dir, { recursive: true, force: true });
});

function load(rust?: string) {
  const registrations: string[] = [];
  const notices: string[] = [];
  const events = new EventEmitter();
  const calls: string[] = [];
  const hooks = new Map<string, (event: object, ctx: ExtensionCommandContext) => Promise<void>>();
  let command: RegisteredCommand["handler"];
  const pi = {
    registerTool: ({ name }: { name: string }) => registrations.push(name),
    registerCommand(name: string, options: Omit<RegisteredCommand, "name" | "sourceInfo">) {
      registrations.push(name);
      command = options.handler;
    },
    registerMessageRenderer: (type: string) => registrations.push(type),
    on(event: string, handler: (event: object, ctx: ExtensionCommandContext) => Promise<void>) {
      registrations.push(event);
      hooks.set(event, handler);
      return () => hooks.delete(event);
    },
    async exec(program: string) {
      calls.push(program);
      events.emit("started");
      await once(events, "finish");
      return { code: 22, stdout: "", stderr: "", truncated: false, killed: false };
    },
  };
  telnyx(pi as unknown as ExtensionAPI, { PI_RUST_VERSION: rust, getAgentDir: () => dir });
  const ui: Pick<ExtensionUIContext, "setStatus" | "notify"> = {
    setStatus() {},
    notify(message) { notices.push(message); },
  };
  const ctx = { mode: "rpc", hasUI: true, ui: ui as ExtensionUIContext } as ExtensionCommandContext;
  return {
    registrations, notices, calls, events,
    start: () => hooks.get("session_start")!({}, ctx),
    run: () => command("hangup", ctx),
    stop: () => hooks.get("session_shutdown")!({}, ctx),
  };
}

it("registers only one copy and does not download on upstream pi", async () => {
  assert.deepEqual(manifest.pi.extensions, ["./src/index.ts"]);
  assert.equal("native" in manifest.pi, false);
  const extension = load();
  assert.deepEqual(extension.registrations, ["phone_call", "telnyx", "telnyx-call", "session_start", "agent_end", "session_shutdown"]);
  await extension.start();
  await extension.run();
  await extension.stop();
  assert.deepEqual(extension.notices, ["No calls in progress."]);
  assert.deepEqual(extension.calls, []);
});

it("honors the TypeScript override on pi-rust", async () => {
  process.env.PI_TELNYX_RUNTIME = "ts";
  const extension = load("0.13.29");
  await extension.start();
  await extension.run();
  await extension.stop();
  assert.deepEqual(extension.notices, ["No calls in progress."]);
  assert.deepEqual(extension.calls, []);
});

it("answers commands during the download and quietly handles failure", { timeout: 5000 }, async () => {
  const extension = load("0.13.29");
  const started = once(extension.events, "started");
  await extension.start();
  await started;
  await extension.run();
  extension.events.emit("finish");
  await extension.run();
  await extension.stop();
  assert.deepEqual(extension.notices, ["No calls in progress.", "No calls in progress."]);
  assert.deepEqual(extension.calls, ["curl"]);
});
