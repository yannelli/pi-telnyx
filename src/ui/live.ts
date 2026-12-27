import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { CallPhase, TranscriptLine } from "../call.ts";
import { singleLine } from "./compat.ts";
import { elapsed, reducedMotion, spinner, waveform, type ThemeLike } from "./kit.ts";

export interface LiveCall {
  callId: string;
  /** The contact name, or the formatted number. */
  who: string;
  purpose: string;
  startedAt: number;
  phase: CallPhase;
  lastLine?: TranscriptLine;
  /** Background calls are stopped with /telnyx hangup. Foreground calls stop with Esc. */
  background: boolean;
}

/** The calls in progress in this pi process. The widget and /telnyx read it. */
export class LiveCalls {
  readonly #calls = new Map<string, LiveCall>();
  readonly #listeners = new Set<() => void>();

  start(call: LiveCall): void {
    this.#calls.set(call.callId, call);
    this.#emit();
  }

  progress(callId: string, phase: CallPhase, lastLine: TranscriptLine | undefined): void {
    const call = this.#calls.get(callId);
    if (!call) return;
    const changed = call.phase !== phase || call.lastLine?.text !== lastLine?.text;
    call.phase = phase;
    call.lastLine = lastLine;
    if (changed) this.#emit();
  }

  /** Esc no longer stops this call. */
  background(callId: string): void {
    const call = this.#calls.get(callId);
    if (!call || call.background) return;
    call.background = true;
    this.#emit();
  }

  end(callId: string): void {
    if (this.#calls.delete(callId)) this.#emit();
  }

  list(): LiveCall[] {
    return [...this.#calls.values()];
  }

  get size(): number {
    return this.#calls.size;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}

const MIN_QUOTE_WIDTH = 12;

/** Two lines per call: state, clock, who and why, a waveform; then the last thing said and how to stop it. */
export function liveLines(theme: ThemeLike, calls: readonly LiveCall[], tick: number, now: number, width: number): string[] {
  const lines: string[] = [];
  for (const call of calls) {
    const clock = elapsed(now - call.startedAt);
    const state =
      call.phase === "connected"
        ? `${theme.fg("success", "●")} ${theme.bold(theme.fg("success", "LIVE"))}`
        : call.phase === "dialing"
          ? `${spinner(theme, tick)} ${theme.bold(theme.fg("accent", "CALLING"))}`
          : `${theme.fg("muted", "■")} ${theme.fg("muted", "WRAPPING UP")}`;
    const left = `${state} ${theme.fg("dim", clock)}  ${theme.bold(singleLine(call.who))} ${theme.fg("muted", `· ${singleLine(call.purpose)}`)}`;
    const wave = call.phase === "connected" ? waveform(theme, tick, 10) : theme.fg("dim", "··········");
    lines.push(spread(left, wave, width));

    const said = call.lastLine
      ? `${theme.fg("muted", call.lastLine.speaker === "callee" ? "they said" : "agent said")} ${theme.italic(`"${singleLine(call.lastLine.text)}"`)}`
      : theme.fg("dim", call.phase === "dialing" ? "ringing…" : "listening…");
    const stop = theme.fg("dim", call.background ? "/telnyx hangup" : "esc hangs up");
    // A long quote is cut before the stop hint is, so the way to hang up always shows.
    const room = width - visibleWidth(stop) - 2;
    lines.push(spread(room >= MIN_QUOTE_WIDTH ? truncateToWidth(`  ${said}`, room, "…") : `  ${said}`, stop, width));
  }
  return lines;
}

/** One line for hosts without component widgets, such as RPC clients. */
export function liveStatus(calls: readonly LiveCall[], now: number): string | undefined {
  if (calls.length === 0) return undefined;
  return calls
    .map((call) => `${call.phase === "connected" ? "● Live" : "Calling"} ${elapsed(now - call.startedAt)} ${call.who}`)
    .join(" · ");
}

export function liveWidget(calls: LiveCalls, still = reducedMotion()) {
  return (tui: { requestRender(): void }, theme: ThemeLike) => {
    let tick = 0;
    const timer = still
      ? undefined
      : setInterval(() => {
          tick++;
          tui.requestRender();
        }, 160);
    (timer as { unref?: () => void } | undefined)?.unref?.();
    // The clock still advances once a second when motion is reduced.
    const clock = still ? setInterval(() => tui.requestRender(), 1000) : undefined;
    (clock as { unref?: () => void } | undefined)?.unref?.();
    const unsubscribe = calls.subscribe(() => tui.requestRender());
    return {
      render: (width: number) => liveLines(theme, calls.list(), tick, Date.now(), width),
      invalidate: () => {},
      dispose: () => {
        if (timer) clearInterval(timer);
        if (clock) clearInterval(clock);
        unsubscribe();
      },
    };
  };
}

/** `left`, then `right` flush with the right edge when both fit. */
function spread(left: string, right: string, width: number): string {
  const gap = width - visibleWidth(left) - visibleWidth(right);
  if (gap >= 2) return `${left}${" ".repeat(gap)}${right}`;
  return truncateToWidth(left, width, "…");
}
