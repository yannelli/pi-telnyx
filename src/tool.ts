import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type { CallBrief } from "./brief.ts";
import type { CallRecord } from "./call.ts";
import { loadConfig, saveConfig } from "./config.ts";
import { describeTarget, resolveTarget, type Target } from "./phone.ts";
import { dial, explainFailure, loadReady } from "./ready.ts";
import { progressLine, reportText } from "./report.ts";
import { lostTrack, type Runtime } from "./runtime.ts";
import { confirmCall } from "./ui/confirm.ts";
import { callHeader, progressText, resultText, type PhoneCallDetails } from "./ui/render.ts";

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
        if (signal?.aborted) throw new Error("The call was cancelled before dialing.");
        if (choice.kind === "cancel") {
          return {
            content: [{ type: "text", text: "The user declined this call. Do not call again unless they ask." }],
            details: details({ ...base, declined: true }),
          };
        }
        if (choice.kind === "save") savedContact = await saveContact(runtime, target, choice.name);
      }

      // No abort signal here: an aborted dial could still ring with no call id to hang up.
      // The watch below sees the aborted signal on its first pass and hangs up instead.
      let record: CallRecord;
      try {
        record = await dial(ready, target, brief);
      } catch (error) {
        throw new Error(explainFailure(error, `placing the call to ${describeTarget(target)}`));
      }

      if (params.background && !signal?.aborted) {
        runtime.followInBackground(record, ready, brief.purpose, {
          done: (finished) => deliver(pi, reportText(finished, ready.config.agentName), details({ ...base, record: finished })),
          // No record in the details: the message shows the failure text instead of a call card.
          failed: (error) => deliver(pi, lostTrack(error, record), details(base)),
        });
        return {
          content: [
            {
              type: "text",
              text: `Calling ${describeTarget(target)} now (call id ${record.callId}). The transcript arrives as a message when the call ends. Keep working, and do not call them again meanwhile.`,
            },
          ],
          details: details({ ...base, record, background: true, savedContact }),
        };
      }

      let finished: CallRecord;
      try {
        finished = await runtime.follow(record, ready, {
          purpose: brief.purpose,
          background: false,
          signal,
          hangUpOnAbort: true,
          onProgress: (progress) =>
            onUpdate?.({
              content: [{ type: "text", text: progressLine(progress) }],
              details: details({ ...base, record: progress.record, phase: progress.phase, elapsedSecs: progress.elapsedSecs }),
            }),
        });
      } catch (error) {
        throw new Error(lostTrack(error, record));
      }

      const saved = savedContact ? `\n\n${savedContact}` : "";
      return {
        content: [{ type: "text", text: `${reportText(finished, ready.config.agentName)}${saved}` }],
        details: details({ ...base, record: finished, savedContact }),
      };
    },

    renderCall(args, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      text.setText(callHeader(theme, args));
      return text;
    },

    renderResult(result, options, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      const info = result.details;
      if (options.isPartial) {
        text.setText(progressText(theme, info ?? {}));
      } else if (!info?.record && !info?.declined) {
        const message = result.content.find((part) => part.type === "text");
        text.setText(theme.fg(context.isError ? "error" : "muted", message && "text" in message ? message.text : ""));
      } else {
        const hint = options.expanded || typeof context.keyHint !== "function" ? "" : context.keyHint("app.tools.expand", "for the full transcript");
        text.setText(resultText(theme, info, options.expanded, hint));
      }
      return text;
    },
  } satisfies ToolDefinition<typeof parameters, PhoneCallDetails>;
}

/** Sends a background call's result to the agent, which starts a turn when pi is idle. */
function deliver(pi: Messenger, text: string, info: PhoneCallDetails): void {
  pi.sendMessage({ customType: MESSAGE_TYPE, content: text, display: true, details: info }, { deliverAs: "followUp", triggerTurn: true });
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

function details(info: PhoneCallDetails): PhoneCallDetails {
  return info;
}
