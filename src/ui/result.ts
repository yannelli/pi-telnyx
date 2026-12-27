import type { AgentToolResult, Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { progressText, resultText, type PhoneCallDetails } from "./render.ts";

interface RenderContext {
  lastComponent?: unknown;
  isError?: boolean;
  keyHint?: unknown;
}

/** Draws phone_call and phone_reply results: live progress, a question from the call, or the finished call. */
export function drawResult(result: AgentToolResult<PhoneCallDetails>, options: ToolRenderResultOptions, theme: Theme, context: RenderContext): Text {
  const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
  const info = result.details;
  if (options.isPartial) {
    text.setText(progressText(theme, info ?? {}));
  } else if (!info?.record && !info?.declined) {
    const message = result.content.find((part) => part.type === "text");
    text.setText(theme.fg(context.isError ? "error" : "muted", message && "text" in message ? message.text : ""));
  } else {
    const hint = options.expanded || typeof context.keyHint !== "function" ? "" : (context.keyHint("app.tools.expand", "for the full transcript") as string);
    text.setText(resultText(theme, info, options.expanded, hint));
  }
  return text;
}
