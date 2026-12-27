import type { AgentToolResult, AgentToolUpdateCallback, ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type { CallBrief } from "./brief.ts";
import type { CallRecord } from "./call.ts";
import { loadConfig, saveConfig } from "./config.ts";
import type { Line, LineEvent } from "./line.ts";
import { describeTarget, formatNumber, resolveTarget, type Target } from "./phone.ts";
import { CallCancelled, dial, explainFailure, loadReady } from "./ready.ts";
import { progressLine, questionText, reportText } from "./report.ts";
import { lostTrack, type Runtime } from "./runtime.ts";
import { confirmCall } from "./ui/confirm.ts";
import { callHeader, type PhoneCallDetails } from "./ui/render.ts";
import { drawResult } from "./ui/result.ts";

export const MESSAGE_TYPE = "telnyx-call";

const parameters = Type.Object({
  to: Type.Optional(
    Type.String({
      description: 'Who to call: "me" for the user (the default), a saved contact name, or an E.164 number such as +15551234567.',
      maxLength: 40,
    }),
  ),
  purpose: Type.String({
    description: 'What the call is about, completing "calling about …", such as "the Friday release". Under 8 words.',
    minLength: 2,
    maxLength: 120,
  }),
  tldr: Type.String({
    description: "What they need to know, written to be spoken: two or three short sentences, no lists or markdown.",
    minLength: 10,
    maxLength: 1500,
  }),
  questions: Type.Optional(
    Type.Array(Type.String({ minLength: 3, maxLength: 300 }), {
      description: "Questions to get answered, most important first. One ask per question, answerable by voice. At most 8.",
      maxItems: 8,
    }),
  ),
  context: Type.Optional(
    Type.String({ description: "Facts the voice agent may use to answer their follow-up questions. Never read out.", maxLength: 4000 }),
  ),
  callee_name: Type.Optional(
    Type.String({ description: "The name of the person you are calling, when they are not a saved contact.", maxLength: 60 }),
  ),
  background: Type.Optional(
    Type.Boolean({
      description: "Return right after dialing and deliver the transcript as a message when the call ends. Default: wait for the call to end.",
    }),
  ),
});

type Messenger = Pick<ExtensionAPI, "sendMessage">;

export function phoneCallTool(pi: Messenger, runtime: Runtime) {
  return {
    name: "phone_call",
    label: "Phone call",
    description:
      "Place a real phone call through Telnyx. A voice agent greets the callee, gives your TLDR, asks your questions one at a time, recaps the answers, and hangs up. Returns the outcome and the transcript. Calls cost money and reach real people.",
    promptSnippet: "Call the user or a contact by phone to give a TLDR and get answers",
    promptGuidelines: [
      "Use phone_call when the user asks you to call them or someone else, or when they asked to be called for decisions you cannot make alone.",
      "The phone_call voice agent knows only what you pass: put everything the callee needs in tldr, questions, and context.",
      "Keep phone_call questions few and voice-friendly, with one ask per question, and the most important first.",
      "After phone_call returns, report the answers to the user and act on them. Call the same person again only if the user asks.",
      "Never use phone_call to reach emergency services or to make calls the user did not ask for.",
    ],
    parameters,
    // Parallel calls would stack confirm dialogs and ring several phones at once.
    executionMode: "sequential",

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      runtime.attach(ctx);
      const ready = await loadReady(runtime.paths);
      if ("error" in ready) throw new Error(ready.error);

      const target = resolveTarget(params.to, ready.config.owner, ready.config.contacts);
      if ("error" in target) throw new Error(target.error);
      const calleeName = params.callee_name?.trim();
      if (calleeName && !target.name) target.name = calleeName;

      const brief: CallBrief = { purpose: params.purpose, tldr: params.tldr, questions: params.questions ?? [], context: params.context };
      const base = { agentName: ready.config.agentName, purpose: brief.purpose };
      let savedContact: string | undefined;

      const policy = ready.config.confirmCalls;
      if (policy === "always" || (policy === "unlisted" && !target.listed)) {
        if (!ctx.hasUI) {
          throw new Error(
            `Calling ${describeTarget(target)} needs the user's confirmation, and pi has no UI in this mode. Ask the user to save the number as a contact with /telnyx.`,
          );
        }
        const choice = await confirmCall(ctx, { target, brief, contacts: ready.config.contacts }, signal);
        if (signal?.aborted) throw new CallCancelled();
        if (choice.kind === "cancel") {
          return {
            content: [{ type: "text", text: "The user declined this call. Do not call again unless they ask." }],
            details: { ...base, declined: true },
          };
        }
        if (choice.kind === "save") savedContact = await saveContact(runtime, target, choice.name);
      }

      // The signal stops the preparation but not the dial itself, which could still ring with no call id to hang up.
      // The line below sees the aborted signal on its first pass and hangs up instead.
      let record: CallRecord;
      try {
        record = await dial(ready, target, brief, { signal });
      } catch (error) {
        if (error instanceof CallCancelled) throw error;
        throw new Error(explainFailure(error, `placing the call to ${describeTarget(target)}`));
      }

      const background = params.background === true && !signal?.aborted;
      const line = runtime.openLine(record, ready, {
        purpose: brief.purpose,
        toOwner: target.isOwner,
        background,
        info: { ...base, savedContact },
        deliver: (event) => deliverEvent(pi, runtime, line, event),
      });
      if (background) {
        const asks = record.asksPi ? " If they ask you something, it arrives as a message: answer it at once with phone_reply and that call id." : "";
        const text = `Calling ${describeTarget(target)} now (call id ${record.callId}). The transcript arrives as a message when the call ends.${asks} Keep working, and do not call them again meanwhile.`;
        return { content: [{ type: "text", text }], details: { ...base, record, background: true, savedContact } };
      }
      return waitOnLine(line, runtime, signal, onUpdate);
    },

    renderCall(args, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      text.setText(callHeader(theme, args));
      return text;
    },

    renderResult: drawResult,
  } satisfies ToolDefinition<typeof parameters, PhoneCallDetails>;
}

/** Waits for the call's next question or its end. Aborting hangs up. */
export async function waitOnLine(
  line: Line,
  runtime: Runtime,
  signal: AbortSignal | undefined,
  onUpdate: AgentToolUpdateCallback<PhoneCallDetails> | undefined,
): Promise<AgentToolResult<PhoneCallDetails>> {
  const hangUp = () => line.stop.abort();
  if (signal?.aborted) hangUp();
  signal?.addEventListener("abort", hangUp, { once: true });
  line.onProgress = (progress) =>
    onUpdate?.({
      content: [{ type: "text", text: progressLine(progress) }],
      details: { ...line.info, record: progress.record, phase: progress.phase, elapsedSecs: progress.elapsedSecs },
    });
  try {
    const event = await line.next();
    if (event.kind !== "question") runtime.closeLine(line);
    if (event.kind === "failed") throw new Error(lostTrack(event.error, line.record));
    return { content: [{ type: "text", text: eventText(line, event) }], details: eventDetails(line, event) };
  } finally {
    line.onProgress = undefined;
    signal?.removeEventListener("abort", hangUp);
  }
}

/** Hands an event to the agent as a message. A question cuts in after the current step, since someone is waiting. */
function deliverEvent(pi: Messenger, runtime: Runtime, line: Line, event: LineEvent): void {
  const message = { customType: MESSAGE_TYPE, content: eventText(line, event), display: true, details: eventDetails(line, event) };
  // The user stopped pi to end this call, so its result waits for their next prompt.
  if (line.stop.signal.aborted) {
    const problem = event.kind === "failed" ? lostTrack(event.error, line.record) : line.record.warning;
    runtime.notify(problem ?? `Hung up on ${line.record.toName ?? formatNumber(line.record.to)}.`, problem ? "error" : "info");
    return pi.sendMessage(message, { deliverAs: "nextTurn" });
  }
  pi.sendMessage(message, { deliverAs: event.kind === "question" ? "steer" : "followUp", triggerTurn: true });
}

function eventText(line: Line, event: LineEvent): string {
  if (event.kind === "question") return questionText(line.record, event.ask.question, line.toOwner);
  if (event.kind === "failed") return lostTrack(event.error, line.record);
  const { agentName = "Agent", savedContact } = line.info;
  return [reportText(event.record, agentName), savedContact].filter(Boolean).join("\n\n");
}

/** A failure has no record in its details, so the message shows the failure text instead of a call card. */
function eventDetails(line: Line, event: LineEvent): PhoneCallDetails {
  if (event.kind === "failed") return line.info;
  return event.kind === "question" ? { ...line.info, record: line.record, question: event.ask.question } : { ...line.info, record: event.record };
}

/** Saves the callee from the confirm card. Returns the sentence for the result, also when saving failed. */
async function saveContact(runtime: Runtime, target: Target, name: string): Promise<string> {
  try {
    const config = await loadConfig(runtime.paths);
    const clash = Object.keys(config.contacts).find((other) => other.toLowerCase() === name.toLowerCase());
    if (clash) return `Not saved as a contact: ${clash} already exists.`;
    config.contacts[name] = target.number;
    await saveConfig(runtime.paths, config);
    target.name = name;
    return `Saved ${name} as a contact.`;
  } catch (error) {
    return `Not saved as a contact: ${(error as Error).message}`;
  }
}
