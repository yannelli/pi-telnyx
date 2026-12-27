import type { ExtensionAPI, ExtensionContext, MessageRenderer } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { telnyxCommand } from "./command.ts";
import { loadConfig, type ConfigPaths } from "./config.ts";
import { loadReady } from "./ready.ts";
import { phoneReplyTool, replySwitch, type ReplyHost } from "./reply-tool.ts";
import { Runtime } from "./runtime.ts";
import { loadStore, markWelcomed } from "./store.ts";
import { phoneCallTool } from "./tool.ts";
import { resultText, type PhoneCallDetails } from "./ui/render.ts";

export type TelnyxExtension = ReturnType<typeof createTelnyx>;

export function createTelnyx(pi: Pick<ExtensionAPI, "exec" | "sendMessage"> & ReplyHost, paths: ConfigPaths) {
  const runtime = new Runtime(paths);
  const reply = phoneReplyTool(runtime);
  const syncReply = replySwitch(pi, reply);

  // Background calls report back as a custom message; this draws it like the tool's own result.
  const renderMessage: MessageRenderer = (message, options, theme) => {
    const info = message.details as PhoneCallDetails | undefined;
    const header = `${theme.fg("toolTitle", theme.bold("phone_call"))} ${theme.fg("dim", "· background call")}`;
    const hint = options.expanded || typeof options.keyHint !== "function" ? "" : options.keyHint("app.tools.expand", "for the full transcript");
    const body = info?.record ? resultText(theme, info, options.expanded, hint) : typeof message.content === "string" ? message.content : "";
    return new Text(`${header}\n${body}`, options.outputPad ?? 1, 0);
  };

  async function start(ctx: ExtensionContext): Promise<void> {
    runtime.attach(ctx);
    try {
      await syncReply((await loadConfig(paths)).askPi);
    } catch (error) {
      runtime.notify(`pi-telnyx: ${(error as Error).message}`, "warning");
    }
    await welcome(runtime, ctx);
  }

  function shutdown(ctx: ExtensionContext): void {
    // Calls keep running on Telnyx with their own time limit. Only the watching stops.
    const left = runtime.stopWatching();
    if (left.length > 0 && ctx.hasUI) {
      ctx.ui.notify(`Stopped following the call with ${left.join(", ")}. Its transcript is in the Telnyx portal.`, "warning");
    }
    runtime.detach();
  }

  return {
    tool: phoneCallTool(pi, runtime), reply, syncReply, command: telnyxCommand(pi, runtime, syncReply),
    renderMessage, start, shutdown, releaseLines: (aborted: boolean) => runtime.releaseLines(aborted),
  };
}

/** One notice on the first interactive start before setup, pointing at /telnyx. */
async function welcome(runtime: Runtime, ctx: ExtensionContext): Promise<void> {
  if (ctx.mode !== "tui") return;
  try {
    const [ready, store] = await Promise.all([loadReady(runtime.paths), loadStore(runtime.paths)]);
    if (!("error" in ready) || store.welcomed) return;
    ctx.ui.notify("pi-telnyx is installed. pi can now call you with a TLDR and its questions. Run /telnyx to set it up in about two minutes.", "info");
    await markWelcomed(runtime.paths);
  } catch (error) {
    ctx.ui.notify(`pi-telnyx: ${(error as Error).message}`, "warning");
  }
}
