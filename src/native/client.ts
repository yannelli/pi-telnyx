import { spawn } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getKeybindings, type Keybinding } from "@earendil-works/pi-tui";
import type { TelnyxExtension } from "../extension.ts";
import type { Tone } from "../ui/kit.ts";
import { Peer, RpcError, type Params } from "./rpc.ts";
import { Surfaces } from "./surfaces.ts";

type Execute = TelnyxExtension["tool"]["execute"];
type Handler = TelnyxExtension["command"]["handler"];
type Update = NonNullable<Parameters<Execute>[3]>;
export interface Client {
  readonly closed: boolean;
  execute: Execute;
  command: Handler;
  stop(): Promise<void>;
}

interface Registrations {
  protocolVersion: number;
  tools: { name: string }[];
  commands: { name: string }[];
}

const tones: Tone[] = ["accent", "muted", "dim", "success", "warning", "error", "text", "border", "borderAccent", "borderMuted", "toolTitle"];

function snapshot({ mode, hasUI, cwd }: ExtensionContext): Params {
  return { mode, hasUI, cwd };
}

export async function startClient(
  binary: string, agentDir: string, pi: ExtensionAPI, ctx: ExtensionContext, signal: AbortSignal,
): Promise<Client> {
  signal.throwIfAborted();
  const child = spawn(binary, [], { stdio: "pipe", windowsHide: true });
  // QuickJS leaves stdin null on spawn failure and emits the error on the next tick.
  if (!child.stdin) return new Promise((_, reject) => child.once("error", reject));
  const updates = new Map<string, Update>();
  let closed = false;
  const { ui } = ctx;
  const peer = new Peer(child.stdout, child.stdin, handle, close);
  const surfaces = new Surfaces(ui, peer);
  child.once("error", close);
  child.once("exit", () => close());
  child.stdin.on("error", close);
  child.stdout.on("error", close);
  if (process.env.PI_TELNYX_DEBUG === "1") child.stderr.pipe(process.stderr, { end: false });
  else child.stderr.resume();

  function close(error = new Error("The pi-telnyx binary stopped.")): void {
    if (closed) return;
    closed = true;
    peer.close(error);
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    surfaces.dispose();
  }

  async function handle(method: string, p: Params, abort: AbortSignal): Promise<unknown> {
    switch (method) {
      case "tool.update":
        return updates.get(String(p.toolCallId))?.(p.partial as Parameters<Update>[0]);
      case "session.sendMessage": {
        const { customType, content, display, details, triggerTurn } = p;
        return pi.sendMessage({ customType: String(customType), content: String(content), display: display === true, details },
          { deliverAs: "followUp", triggerTurn: triggerTurn === true });
      }
      case "exec":
        return pi.exec(String(p.command), p.args as string[], { signal: abort });
      case "ui.notify":
        return ui.notify(String(p.message), p.type as "info" | "warning" | "error");
      case "ui.setStatus":
        return ui.setStatus(String(p.key), typeof p.text === "string" ? p.text : undefined);
      case "ui.select":
        return ui.select(String(p.title), p.options as string[], { signal: abort, blockedKind: p.blockedKind as "permission" });
      case "ui.confirm":
        return ui.confirm(String(p.title), String(p.message), { signal: abort });
      case "ui.input":
        return ui.input(String(p.title), p.placeholder as string | undefined, { signal: abort });
      case "ui.getTheme":
        return { fg: Object.fromEntries(tones.map((key) => [key, ui.theme.getFgAnsi(key)])), dim: [] };
      case "keybindings.get":
        return Object.fromEntries((p.ids as Keybinding[]).map((key) => [key, getKeybindings().getKeys(key).join("/")]));
      case "ui.setWidget":
        return surfaces.widget(String(p.key), p.lines as string[] | null);
      case "ui.custom":
        return surfaces.custom(String(p.surface), p.lines as string[]);
      case "ui.update":
        return surfaces.update(String(p.surface), p.lines as string[]);
      case "ui.close":
        return surfaces.close(String(p.surface));
      default:
        throw new RpcError(-32601, `Unknown method: ${method}`);
    }
  }

  const abort = () => close(new Error("Binary startup cancelled."));
  const timer = setTimeout(() => close(new Error("Binary startup timed out.")), 5000);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const init = await peer.request<Registrations>("initialize", {
      protocolVersion: 1, agentDir, platform: process.platform, features: ["ui.getTheme"], ...snapshot(ctx),
    });
    if (init.protocolVersion !== 1 || init.tools?.[0]?.name !== "phone_call" || init.commands?.[0]?.name !== "telnyx") {
      throw new Error("Incompatible pi-telnyx binary.");
    }
    peer.notify("initialized");
    await peer.request("event", { name: "session_start", ctx: snapshot(ctx) });
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }

  return {
    get closed() { return closed; },
    async execute(toolCallId, params, cancel, update, context) {
      if (update) updates.set(toolCallId, update);
      try {
        return await peer.request<Awaited<ReturnType<Execute>>>("tool.execute", {
          toolCallId, params, name: "phone_call", ctx: snapshot(context),
        }, cancel);
      } finally {
        updates.delete(toolCallId);
      }
    },
    command: (args, context) => peer.request<void>("command.run", { name: "telnyx", args, ctx: snapshot(context) }),
    async stop() {
      if (closed) return;
      const deadline = setTimeout(close, 1500);
      try {
        await peer.request("event", { name: "session_shutdown", ctx: snapshot(ctx) });
        await peer.request("shutdown", {});
        peer.notify("exit");
        child.stdin.end();
      } finally {
        clearTimeout(deadline);
        close();
      }
    },
  };
}
