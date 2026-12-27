import * as host from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { agentDir, configPaths } from "./config.ts";
import { createTelnyx } from "./extension.ts";
import type { Client } from "./native/client.ts";
import { MESSAGE_TYPE } from "./tool.ts";

interface Host {
  PI_RUST_VERSION?: string;
  getAgentDir(): string;
}

export default function telnyx(pi: ExtensionAPI, runtime: Host = host): void {
  const rust = runtime.PI_RUST_VERSION;
  const dir = rust ? runtime.getAgentDir() : agentDir();
  const local = createTelnyx({
    exec: pi.exec.bind(pi),
    sendMessage: (message, options) => pi.sendMessage(message, options),
    getActiveTools: () => pi.getActiveTools(),
    setActiveTools: (names) => pi.setActiveTools(names),
    registerReply: (reply) => pi.registerTool({
      ...reply,
      execute: (...args) => (select()?.reply ?? reply.execute)(...args),
    }),
  }, configPaths(dir));
  const { name, ...command } = local.command;
  const session = new AbortController();
  let client: Client | undefined;
  let preparing: Promise<void> | undefined;
  let usingSource = false;

  // Never move a live call between runtimes or replay a request if its child exits.
  function select(): Client | undefined {
    if (client && !client.closed) return client;
    usingSource = true;
    return undefined;
  }

  pi.registerTool({
    ...local.tool,
    execute: (...args) => (select()?.execute ?? local.tool.execute)(...args),
  });
  pi.registerCommand(name, {
    ...command,
    handler: (args, ctx) => (select()?.command ?? command.handler)(args, ctx),
  });
  pi.registerMessageRenderer(MESSAGE_TYPE, local.renderMessage);
  pi.on("session_start", async (_event, ctx) => {
    await local.start(ctx);
    if (rust && process.env.PI_TELNYX_RUNTIME !== "ts" && !preparing) {
      preparing = prepare(ctx).catch(reportFallback);
    }
  });
  pi.on("agent_end", async (event, ctx) => {
    const last = event.messages.at(-1);
    const aborted = last?.role === "assistant" && last.stopReason === "aborted";
    if (client && !client.closed) await client.agentEnd(aborted, ctx);
    else local.releaseLines(aborted);
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    session.abort();
    await preparing;
    await client?.stop().catch(reportFallback);
    local.shutdown(ctx);
  });

  async function prepare(ctx: ExtensionContext): Promise<void> {
    const { cachedBinary, installedVersion, supportsBinary, markFailed } = await import("./native/install.ts");
    if (!supportsBinary(rust)) return;
    const binary = await cachedBinary(pi.exec.bind(pi), dir, await installedVersion(), session.signal);
    if (!binary || usingSource || session.signal.aborted) return;
    const { startClient } = await import("./native/client.ts");
    let ready: Client;
    try {
      ready = await startClient(binary, dir, pi, ctx, session.signal, local.syncReply);
    } catch (error) {
      if (!session.signal.aborted) await markFailed(binary, error);
      throw error;
    }
    if (usingSource || session.signal.aborted) await ready.stop();
    else client = ready;
  }
}

function reportFallback(error: unknown): void {
  if (process.env.PI_TELNYX_DEBUG === "1") console.error("pi-telnyx: using TypeScript", error);
}
