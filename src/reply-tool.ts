import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { explainFailure } from "./ready.ts";
import type { Runtime } from "./runtime.ts";
import { waitOnLine } from "./tool.ts";
import { singleLine } from "./ui/compat.ts";
import type { PhoneCallDetails } from "./ui/render.ts";
import { drawResult } from "./ui/result.ts";

export const REPLY_TOOL = "phone_reply";

const parameters = Type.Object({
  message: Type.String({
    description: "What to tell the person on the line: one or two short sentences, written to be spoken. No markdown, code, paths, or URLs.",
    minLength: 1,
    maxLength: 500,
  }),
  call_id: Type.String({ description: "The call id from the question you are answering." }),
});

export interface ReplyHost {
  registerReply(tool: ReturnType<typeof phoneReplyTool>): void | Promise<void>;
  getActiveTools(): string[] | Promise<string[]>;
  setActiveTools(names: string[]): void | Promise<void>;
}

/** Offers phone_reply only while the voice agent may ask pi things. */
export function replySwitch(pi: ReplyHost, reply: ReturnType<typeof phoneReplyTool>) {
  let registered = false;
  return async (on: boolean): Promise<void> => {
    if (!registered) {
      if (!on) return;
      await pi.registerReply(reply);
      registered = true;
      return;
    }
    const active = await pi.getActiveTools();
    if (active.includes(REPLY_TOOL) !== on) {
      await pi.setActiveTools(on ? [...active, REPLY_TOOL] : active.filter((name) => name !== REPLY_TOOL));
    }
  };
}

export function phoneReplyTool(runtime: Runtime) {
  return {
    name: REPLY_TOOL,
    label: "Phone reply",
    description:
      "Say something to the person on a live phone_call through the voice agent. Use it to answer a question the call sent you. For a call you are waiting on, it returns the next question or the finished transcript.",
    promptSnippet: "Answer someone who is on a live phone call",
    promptGuidelines: [
      "When a phone_call asks you something, a person is holding the phone. Call phone_reply right away, before any other work, with one or two short spoken sentences.",
      "For a live call question, skip long reasoning and searches. Make at most one quick lookup, and otherwise use phone_reply to say you will follow up.",
    ],
    parameters,
    executionMode: "sequential",

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      runtime.attach(ctx);
      const line = runtime.findLine(params.call_id);
      try {
        await line.reply(params.message);
      } catch (error) {
        // They hung up while pi was answering. The transcript is the useful part now.
        if (!line.open && !line.background) return waitOnLine(line, runtime, signal, onUpdate);
        throw line.open ? new Error(explainFailure(error, "sending your words to the call")) : error;
      }
      if (line.background) {
        const text = "They are hearing it now. Another question or the transcript arrives as a message.";
        return { content: [{ type: "text", text }], details: {} };
      }
      return waitOnLine(line, runtime, signal, onUpdate);
    },

    renderCall(args, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      text.setText(`${theme.fg("toolTitle", theme.bold(REPLY_TOOL))} ${theme.fg("accent", "→")} ${theme.italic(`"${singleLine(args.message ?? "")}"`)}`);
      return text;
    },

    renderResult: drawResult,
  } satisfies ToolDefinition<typeof parameters, PhoneCallDetails>;
}
