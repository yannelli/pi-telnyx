import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { registerTelnyxCommand } from "./command.ts";
import { configPaths, loadConfig } from "./config.ts";
import { loadReady } from "./ready.ts";
import { syncReplyTool } from "./reply-tool.ts";
import { Runtime } from "./runtime.ts";
import { loadStore, markWelcomed } from "./store.ts";
import { MESSAGE_TYPE, registerPhoneCallTool } from "./tool.ts";
import { resultText, type PhoneCallDetails } from "./ui/render.ts";

export default function telnyx(pi: ExtensionAPI): void {
  const runtime = new Runtime(configPaths());

  registerPhoneCallTool(pi, runtime);
  registerTelnyxCommand(pi, runtime);

  // Background calls report back as a custom message; this draws it like the tool's own result.
  pi.registerMessageRenderer(MESSAGE_TYPE, (message, options, theme) => {
    const info = message.details as PhoneCallDetails | undefined;
    const header = `${theme.fg("toolTitle", theme.bold("phone_call"))} ${theme.fg("dim", "· background call")}`;
    const hint = options.expanded || typeof options.keyHint !== "function" ? "" : options.keyHint("app.tools.expand", "for the full transcript");
    const body = info?.record ? resultText(theme, info, options.expanded, hint) : typeof message.content === "string" ? message.content : "";
    return new Text(`${header}\n${body}`, options.outputPad ?? 1, 0);
  });

  pi.on("session_start", async (_event, ctx) => {
    runtime.attach(ctx);
    await offerReplyTool(pi, runtime);
    await welcome(runtime, ctx);
  });

  pi.on("agent_end", (event) => {
    const last = event.messages.at(-1);
    runtime.releaseLines(last?.role === "assistant" && last.stopReason === "aborted");
  });

  pi.on("session_shutdown", (_event, ctx) => {
    // Calls keep running on Telnyx with their own time limit. Only the watching stops.
    const left = runtime.stopWatching();
    if (left.length > 0 && ctx.hasUI) {
      ctx.ui.notify(`Stopped following the call with ${left.join(", ")}. Its transcript is in the Telnyx portal.`, "warning");
    }
    runtime.detach();
  });
}

async function offerReplyTool(pi: ExtensionAPI, runtime: Runtime): Promise<void> {
  try {
    syncReplyTool(pi, runtime, (await loadConfig(runtime.paths)).askPi);
  } catch (error) {
    runtime.notify(`pi-telnyx: ${(error as Error).message}`, "warning");
  }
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
