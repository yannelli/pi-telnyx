import type { CallOutcome, CallPhase, CallRecord, TranscriptLine } from "../call.ts";
import { formatNumber } from "../phone.ts";
import { clock } from "../report.ts";
import { singleLine } from "./compat.ts";
import type { ThemeLike, Tone } from "./kit.ts";

/** The `details` of every phone_call result and update. */
export interface PhoneCallDetails {
  record?: CallRecord;
  agentName?: string;
  purpose?: string;
  phase?: CallPhase;
  elapsedSecs?: number;
  declined?: boolean;
  background?: boolean;
  /** What the person on the line is asking pi. */
  question?: string;
  /** The contact name saved from the confirm card, or why saving failed. */
  savedContact?: string;
}

export interface CallArgs {
  to?: string;
  purpose?: string;
  questions?: string[];
  background?: boolean;
}

const OUTCOME_LINES: Record<CallOutcome, { icon: string; text: string; tone: Tone }> = {
  completed: { icon: "✓", text: "Call completed", tone: "success" },
  no_response: { icon: "!", text: "Nobody spoke, probably voicemail", tone: "warning" },
  not_answered: { icon: "!", text: "Not answered", tone: "warning" },
  hung_up: { icon: "■", text: "Hung up from pi", tone: "muted" },
  timed_out: { icon: "✕", text: "Still running at the deadline", tone: "error" },
};

const END_REASONS: Record<string, string> = {
  assistant_hangup: "the voice agent hung up",
  user_hangup: "they hung up",
  timeout: "silence or the time limit",
  transfer: "transferred",
  error: "a Telnyx error",
};

const RECAP_LINES = 4;

/** The tool row header: phone_call → who · why · how many questions. */
export function callHeader(theme: ThemeLike, args: CallArgs): string {
  const parts = [theme.fg("accent", `→ ${args.to?.trim() || "me"}`)];
  if (args.purpose) parts.push(theme.fg("muted", args.purpose));
  const count = args.questions?.length ?? 0;
  if (count > 0) parts.push(theme.fg("dim", count === 1 ? "1 question" : `${count} questions`));
  if (args.background) parts.push(theme.fg("dim", "in the background"));
  return `${theme.fg("toolTitle", theme.bold("phone_call"))} ${parts.join(theme.fg("dim", " · "))}`;
}

/** One line while the call runs. */
export function progressText(theme: ThemeLike, details: PhoneCallDetails): string {
  const record = details.record;
  if (!record) return theme.fg("dim", "Dialing…");
  const who = record.toName ?? formatNumber(record.to);
  const time = theme.fg("dim", clock(details.elapsedSecs ?? 0));
  if (details.phase === "connected") {
    const last = record.transcript.at(-1);
    const said = last ? ` ${theme.fg("muted", last.speaker === "callee" ? "they said" : "agent said")} ${theme.italic(`"${singleLine(last.text)}"`)}` : "";
    return `${theme.fg("success", "● Live")} ${time} ${theme.bold(who)}${said}`;
  }
  if (details.phase === "ended") return `${theme.fg("muted", "■ Ended")} ${time} ${theme.fg("muted", "collecting the transcript…")}`;
  return `${theme.fg("accent", "◌ Calling")} ${time} ${theme.bold(who)} ${theme.fg("dim", "ringing…")}`;
}

/** The finished call: outcome, then the recap or, expanded, the questions and the whole transcript. */
export function resultText(theme: ThemeLike, details: PhoneCallDetails, expanded: boolean, expandHint: string): string {
  if (details.declined) return theme.fg("muted", "Not called. You declined.");
  const record = details.record;
  if (!record) return "";
  if (details.question) {
    return `${theme.fg("success", "● Live")} ${theme.bold(record.toName ?? formatNumber(record.to))} ${theme.fg("muted", "asks")} ${theme.italic(`"${singleLine(details.question)}"`)}`;
  }
  if (details.background && !record.outcome) {
    return `${theme.fg("accent", "↗")} Calling ${theme.bold(record.toName ?? formatNumber(record.to))} in the background. ${theme.fg("muted", "The transcript arrives as a message.")}`;
  }

  const outcome = record.outcome ? OUTCOME_LINES[record.outcome] : { icon: "…", text: "In progress", tone: "accent" as Tone };
  const facts = [theme.bold(theme.fg(outcome.tone, `${outcome.icon} ${outcome.text}`))];
  if (record.durationSecs !== undefined) facts.push(theme.fg("muted", clock(record.durationSecs)));
  const reason = record.endReason ? END_REASONS[record.endReason] : undefined;
  if (reason) facts.push(theme.fg("muted", reason));
  const lines = [facts.join(theme.fg("dim", " · "))];
  if (record.warning) lines.push(theme.fg("warning", `! ${record.warning}`));
  if (details.savedContact) lines.push(theme.fg("muted", details.savedContact));

  const agent = details.agentName ?? "Agent";
  const callee = record.toName?.split(/\s+/)[0] || "Them";
  const say = (line: TranscriptLine) =>
    `${line.speaker === "agent" ? theme.fg("accent", agent) : theme.fg("success", callee)}${theme.fg("dim", ":")} ${line.text}`;

  if (expanded) {
    if (record.questions.length > 0) {
      lines.push("", theme.fg("muted", "Questions"));
      record.questions.forEach((question, index) => lines.push(`${theme.fg("accent", `${index + 1}.`)} ${question}`));
    }
    if (record.transcript.length > 0) lines.push("", theme.fg("muted", "Transcript"), ...record.transcript.map(say));
    return lines.join("\n");
  }

  if (record.transcript.length > 0) {
    const recap = record.transcript.slice(-RECAP_LINES);
    const earlier = record.transcript.length - RECAP_LINES;
    if (earlier > 0) lines.push(theme.fg("dim", `… ${earlier} earlier ${earlier === 1 ? "line" : "lines"}`));
    lines.push(...recap.map(say));
  }
  if (expandHint) lines.push(theme.fg("dim", expandHint));
  return lines.join("\n");
}
