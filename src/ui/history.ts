import { matchesKey } from "@earendil-works/pi-tui";
import type { CallOutcome } from "../call.ts";
import { formatNumber } from "../phone.ts";
import { clock } from "../report.ts";
import type { CallEntry } from "../store.ts";
import { wrap, type Hint, type ThemeLike, type Tone } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

const OUTCOME_TAGS: Record<CallOutcome, { text: string; tone: Tone }> = {
  completed: { text: "answered", tone: "success" },
  no_response: { text: "voicemail", tone: "warning" },
  not_answered: { text: "no answer", tone: "warning" },
  hung_up: { text: "hung up", tone: "muted" },
  timed_out: { text: "timed out", tone: "error" },
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PAGE = 14;

export function outcomeTag(outcome: CallOutcome | undefined): { text: string; tone: Tone } {
  return outcome ? OUTCOME_TAGS[outcome] : { text: "in progress", tone: "accent" };
}

/** "today 14:02", "yesterday 09:10", or "Dec 26 14:02", in local time. */
export function when(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const day = (value: Date) => `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(date) === day(now)) return `today ${time}`;
  if (day(date) === day(yesterday)) return `yesterday ${time}`;
  return `${MONTHS[date.getMonth()]} ${date.getDate()} ${time}`;
}

export function who(entry: CallEntry): string {
  return entry.record.toName ?? formatNumber(entry.record.to);
}

/** Recent calls, newest first. Enter opens the transcript. */
export class HistoryScreen implements Screen {
  readonly title = "Recent calls";
  readonly #context: ScreenContext;
  readonly #list = new ListView([], 9);
  #armed = false;

  constructor(context: ScreenContext) {
    this.#context = context;
    this.#refresh();
  }

  body(width: number): string[] {
    const { theme, ports } = this.#context;
    const lines: string[] = [];
    if (!ports.config.keepHistory) lines.push(theme.fg("warning", "History is off. Turn it on in Settings to keep new calls."), "");
    if (ports.calls.length === 0) {
      lines.push(...wrap("No calls yet. Ask pi to call you, or pick Call me now on the first screen.", width).map((line) => theme.fg("muted", line)));
      return lines;
    }
    lines.push(...this.#list.render(theme, width));
    if (this.#armed) lines.push("", theme.fg("warning", "Press c again to delete all recent calls."));
    return lines;
  }

  hints(): Hint[] {
    return this.#context.ports.calls.length === 0
      ? [["esc", "back"]]
      : [["enter", "transcript"], ["c", "clear all"], ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys, ports } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (matchesKey(data, "c") && ports.calls.length > 0) {
      if (!this.#armed) {
        this.#armed = true;
        return undefined;
      }
      this.#armed = false;
      ports.calls.splice(0);
      this.#refresh();
      ports.clearHistory().then(
        () => this.#context.flash("Deleted recent calls."),
        (error: unknown) => this.#context.flash(`Could not delete: ${(error as Error).message}`, "error"),
      );
      return undefined;
    }
    this.#armed = false;
    if (this.#list.handle(data, keys) !== "select") return undefined;
    const entry = ports.calls.find((item) => item.record.callId === this.#list.selected()?.id);
    return entry ? { kind: "push", screen: new TranscriptScreen(this.#context, entry) } : undefined;
  }

  #refresh(): void {
    const rows: Row[] = this.#context.ports.calls.map((entry) => {
      const length = entry.record.durationSecs !== undefined ? ` · ${clock(entry.record.durationSecs)}` : "";
      return {
        id: entry.record.callId,
        label: who(entry),
        detail: `${when(entry.record.startedAt)}${length} · ${entry.purpose}`,
        tag: outcomeTag(entry.record.outcome),
      };
    });
    this.#list.setRows(rows);
  }
}

/** One call: facts, questions, and the transcript, scrolled with the arrow and page keys. */
export class TranscriptScreen implements Screen {
  readonly title: string;
  readonly #context: ScreenContext;
  readonly #entry: CallEntry;
  #offset = 0;
  #total = 0;
  #playing: AbortController | undefined;
  #deleteTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(context: ScreenContext, entry: CallEntry) {
    this.#context = context;
    this.#entry = entry;
    this.title = who(entry);
  }

  right(): string {
    const tag = outcomeTag(this.#entry.record.outcome);
    return this.#context.theme.fg(tag.tone, tag.text);
  }

  body(width: number): string[] {
    const all = transcriptLines(this.#context.theme, this.#entry, this.#context.ports.config.agentName, width);
    this.#total = all.length;
    this.#offset = Math.max(0, Math.min(this.#offset, all.length - PAGE));
    const shown = all.slice(this.#offset, this.#offset + PAGE);
    if (all.length > PAGE) {
      const end = Math.min(all.length, this.#offset + PAGE);
      shown.push("", this.#context.theme.fg("dim", `lines ${this.#offset + 1}-${end} of ${all.length}`));
    }
    if (this.#deleteTimer !== undefined) {
      const warning = wrap("Press x again to delete the recording from Telnyx.", width);
      shown.push("", ...warning.map((line) => this.#context.theme.fg("warning", line)));
    }
    return shown;
  }

  hints(): Hint[] {
    const recording: Hint[] = this.#recorded() ? [["p", this.#playing ? "stop" : "play recording"], ["x", "delete recording"]] : [];
    return [...(this.#total > PAGE ? ([["↑↓", "scroll"]] as Hint[]) : []), ...recording, ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (this.#recorded() && matchesKey(data, "x")) {
      this.#delete();
      return undefined;
    }
    this.#cancelDelete();
    if (this.#recorded() && matchesKey(data, "p")) this.#play();
    if (keys.matches(data, "tui.select.up")) this.#offset = Math.max(0, this.#offset - 1);
    else if (keys.matches(data, "tui.select.down")) this.#offset++;
    else if (matchesKey(data, "pageUp")) this.#offset = Math.max(0, this.#offset - PAGE);
    else if (matchesKey(data, "pageDown")) this.#offset += PAGE;
    return undefined;
  }

  close(): void {
    this.#cancelDelete();
    this.#playing?.abort();
  }

  #recorded(): boolean {
    return this.#entry.record.recorded === true && this.#context.ports.voice !== undefined;
  }

  #play(): void {
    if (this.#playing) {
      this.#playing.abort();
      this.#playing = undefined;
      return;
    }
    const stop = new AbortController();
    this.#playing = stop;
    this.#context.ports.voice
      ?.playRecording(this.#entry.record.callId, stop.signal)
      .then(
        (found) => {
          if (!found) this.#context.flash("Telnyx has no recording of this call yet.", "warning");
        },
        (error: unknown) => {
          if (!stop.signal.aborted) this.#context.flash(`Could not play it: ${(error as Error).message}`, "error");
        },
      )
      .finally(() => {
        if (this.#playing === stop) this.#playing = undefined;
        this.#context.render();
      });
  }

  #cancelDelete(): void {
    if (this.#deleteTimer !== undefined) clearTimeout(this.#deleteTimer);
    this.#deleteTimer = undefined;
  }

  #delete(): void {
    if (this.#deleteTimer === undefined) {
      this.#deleteTimer = setTimeout(() => {
        this.#deleteTimer = undefined;
        this.#context.render();
      }, 3500);
      (this.#deleteTimer as { unref?: () => void }).unref?.();
      return;
    }
    this.#cancelDelete();
    this.#context.ports.voice?.deleteRecording(this.#entry.record.callId).then(
      (found) => this.#context.flash(found ? "Deleted the recording." : "Telnyx has no recording of this call.", found ? "success" : "warning"),
      (error: unknown) => this.#context.flash(`Could not delete it: ${(error as Error).message}`, "error"),
    );
  }
}

export function transcriptLines(theme: ThemeLike, entry: CallEntry, agentName: string, width: number): string[] {
  const { record } = entry;
  const callee = record.toName?.split(/\s+/)[0] ?? "Them";
  const facts = [when(record.startedAt), record.durationSecs !== undefined ? clock(record.durationSecs) : undefined, formatNumber(record.to), record.recorded ? "recorded" : undefined];
  const lines = [theme.fg("muted", facts.filter(Boolean).join(" · ")), ...wrap(entry.purpose, width).map((line) => theme.bold(line))];
  if (record.questions.length > 0) {
    lines.push("", theme.fg("muted", "Questions"));
    record.questions.forEach((question, index) => {
      wrap(question, width - 5).forEach((line, part) => lines.push(`${part === 0 ? theme.fg("accent", ` ${index + 1}.`) : "   "} ${line}`));
    });
  }
  lines.push("", theme.fg("muted", "Transcript"));
  if (record.transcript.length === 0) lines.push(theme.fg("dim", "Nothing was said on this call."));
  for (const line of record.transcript) {
    const label = line.speaker === "agent" ? theme.fg("accent", agentName) : theme.fg("success", callee);
    const indent = Math.min(12, Math.max(agentName.length, callee.length) + 2);
    wrap(line.text, Math.max(10, width - indent)).forEach((part, index) => {
      lines.push(index === 0 ? `${label}${" ".repeat(Math.max(1, indent - (line.speaker === "agent" ? agentName : callee).length))}${part}` : `${" ".repeat(indent)}${part}`);
    });
  }
  if (record.warning) lines.push("", theme.fg("warning", `! ${record.warning}`));
  lines.push("", theme.fg("dim", `call ${record.callId}`));
  return lines;
}
