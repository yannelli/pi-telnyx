import type { ExecResult, ExtensionCommandContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Check } from "typebox/value";
import { configPaths } from "../src/config.ts";
import { createTelnyx } from "../src/extension.ts";
import { MESSAGE_TYPE } from "../src/tool.ts";
import { notify, request, RpcError, serve, type Params } from "./rpc.ts";
import { configureUI, handleUI, theme, ui } from "./ui.ts";

let extension: ReturnType<typeof createTelnyx> | undefined;
let supportsTheme = false;

function initialize(params: Params) {
  if (typeof params.protocolVersion !== "number" || params.protocolVersion < 1) {
    throw new RpcError(-32602, "pi-telnyx needs native protocol version 1");
  }
  const paths = configPaths(typeof params.agentDir === "string" ? params.agentDir : undefined);
  extension = createTelnyx({
    registerReply: (reply) => request<void>("register.tool", { ...reply, renderCall: true, renderResult: true }),
    getActiveTools: () => request<string[]>("tools.getActive", {}),
    setActiveTools: (names) => request<void>("tools.setActive", { names }),
    exec: (command, args, { signal, ...options } = {}) => request<ExecResult>("exec", { command, args, ...options }, signal),
    sendMessage: (message, options) => notify("session.sendMessage", { ...message, ...options }),
  }, paths);
  const { command, tool } = extension;
  const features = Array.isArray(params.features) ? params.features : [];
  supportsTheme = features.includes("ui.getTheme");
  return {
    protocolVersion: 1,
    tools: [{ ...tool, renderCall: true, renderResult: true }],
    commands: [{ name: command.name, description: command.description, completions: true }],
    messageRenderers: [MESSAGE_TYPE],
    events: ["session_start", "session_shutdown", "agent_end", ...(features.includes("theme_changed") ? ["theme_changed"] : [])],
  };
}

function context(params: Params): ExtensionCommandContext & ExtensionToolContext {
  const ctx = params.ctx as Params;
  if (!ctx || typeof ctx.hasUI !== "boolean") throw new RpcError(-32602, "Missing pi context");
  return { ...ctx, ui } as ExtensionCommandContext & ExtensionToolContext;
}

// Protocol v1: https://github.com/yannelli/pi-rust/blob/main/docs/extensions/native-protocol.md
serve(async (method, p, signal) => {
  if (method === "initialize") return initialize(p);
  if (!extension) throw new RpcError(-32600, "Expected initialize");
  const { command, tool, reply, renderMessage } = extension;

  switch (method) {
    case "initialized":
    case "shutdown":
      return null;
    case "event": {
      const ctx = context(p);
      if (p.name === "session_start") {
        if (ctx.mode === "tui" && supportsTheme) await configureUI();
        await extension.start(ctx);
      }
      if (p.name === "agent_end") {
        const event = p.event as { aborted?: boolean; messages?: { role: string; stopReason?: string }[] };
        const last = event.messages?.at(-1);
        extension.releaseLines(event.aborted ?? (last?.role === "assistant" && last.stopReason === "aborted"));
      }
      if (p.name === "session_shutdown") extension.shutdown(ctx);
      return {};
    }
    case "command.complete":
    case "command.run":
      if (p.name !== command.name) throw new RpcError(-32602, "Unknown command");
      if (method === "command.complete") return command.getArgumentCompletions?.(String(p.prefix ?? ""));
      return command.handler(String(p.args ?? ""), context(p));
    case "tool.execute": {
      const { name, toolCallId, params } = p;
      if (typeof toolCallId !== "string") throw new RpcError(-32602, "Missing tool call ID");
      if (name === reply.name && Check(reply.parameters, params)) {
        return reply.execute(toolCallId, params, signal, (partial) => notify("tool.update", { toolCallId, partial }), context(p));
      }
      if (name !== tool.name || !Check(tool.parameters, params)) {
        throw new RpcError(-32602, "Invalid phone_call request");
      }
      return tool.execute(toolCallId, params, signal, (partial) => notify("tool.update", { toolCallId, partial }), context(p));
    }
    case "render.toolCall": {
      if (p.toolName === reply.name) {
        type Reply = Parameters<typeof reply.renderCall>;
        const row = reply.renderCall(p.args as Reply[0], theme, p.context as Reply[2]);
        return { lines: row.render(Number(p.width)) };
      }
      type Call = Parameters<typeof tool.renderCall>;
      const row = tool.renderCall(p.args as Call[0], theme, p.context as Call[2]);
      return { lines: row.render(Number(p.width)) };
    }
    case "render.toolResult": {
      type Result = Parameters<typeof tool.renderResult>;
      const row = tool.renderResult(p.result as Result[0], p.options as Result[1], theme, p.context as Result[3]);
      return { lines: row.render(Number(p.width)) };
    }
    case "render.message": {
      type Message = Parameters<typeof renderMessage>;
      const row = renderMessage(p.message as Message[0], p.options as Message[1], theme);
      return row ? { lines: row.render(Number(p.width)) } : null;
    }
    case "ui.resize":
    case "ui.key":
    case "ui.closed":
    case "theme.changed":
      return handleUI(method, p);
    default:
      throw new RpcError(-32601, `Unknown method: ${method}`);
  }
});
