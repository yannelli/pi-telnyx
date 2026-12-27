import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { watchCall, type CallProgress, type CallRecord } from "./call.ts";
import type { ConfigPaths } from "./config.ts";
import { Line, type LineEvent } from "./line.ts";
import { formatNumber } from "./phone.ts";
import { explainFailure, type Ready } from "./ready.ts";
import { rememberCall } from "./store.ts";
import type { PhoneCallDetails } from "./ui/render.ts";
import { LiveCalls, liveStatus, liveWidget } from "./ui/live.ts";

export const LIVE_KEY = "telnyx-live";

type UiContext = Pick<ExtensionContext, "ui" | "mode" | "hasUI">;

/** What to tell the agent or user when following a call failed. The call itself may still be running. */
export function lostTrack(error: unknown, record: CallRecord): string {
  return `${explainFailure(error, `following the call to ${record.toName ?? formatNumber(record.to)}`)} The call may still be running. Its transcript is in the Telnyx portal under AI Assistants, Conversations (call id ${record.callId}).`;
}

export interface FollowOptions {
  purpose: string;
  background: boolean;
  signal?: AbortSignal;
  /** Read when the signal aborts, since a call can move to the background. */
  hangUpOnAbort: () => boolean;
  onProgress?: (progress: CallProgress) => void;
}

export interface OpenLineOptions {
  purpose: string;
  toOwner: boolean;
  background: boolean;
  info?: PhoneCallDetails;
  deliver(event: LineEvent): void;
}

/** State shared by the tool and the command: live calls, their widget, hangups, and history. */
export class Runtime {
  readonly paths: ConfigPaths;
  readonly live = new LiveCalls();
  readonly #lines = new Map<string, Line>();
  readonly #hangups = new Map<string, () => Promise<void>>();
  /** Calls the user ended with /telnyx. Telnyx reports them like any other ended call. */
  readonly #hungUp = new Set<string>();
  #ui: UiContext | undefined;
  #widget = false;

  constructor(paths: ConfigPaths) {
    this.paths = paths;
    this.live.subscribe(() => this.#refresh());
  }

  /** Remembers the newest UI, so a background call can update the widget after its tool returned. */
  attach(ctx: UiContext): void {
    if (this.#ui?.ui !== ctx.ui) this.#widget = false;
    this.#ui = ctx;
    this.#refresh();
  }

  detach(): void {
    if (this.#ui?.hasUI) {
      if (this.#ui.mode === "tui") this.#ui.ui.setWidget(LIVE_KEY, undefined);
      else this.#ui.ui.setStatus(LIVE_KEY, undefined);
    }
    this.#widget = false;
    this.#ui = undefined;
  }

  notify(message: string, level: "info" | "warning" | "error"): void {
    if (this.#ui?.hasUI) this.#ui.ui.notify(message, level);
  }

  /** Watches a placed call with the live widget and saves it to Recent calls when it ends. */
  async follow(record: CallRecord, ready: Ready, options: FollowOptions): Promise<CallRecord> {
    const { client, config } = ready;
    this.live.start({
      callId: record.callId,
      who: record.toName ?? formatNumber(record.to),
      purpose: options.purpose,
      startedAt: Date.parse(record.startedAt),
      phase: "dialing",
      background: options.background,
    });
    this.#hangups.set(record.callId, () => client.hangup(record.callId));
    try {
      const finished = await watchCall(record, {
        client,
        assistantId: config.assistantId,
        ringSeconds: config.ringSeconds,
        maxMinutes: config.maxMinutes,
        signal: options.signal,
        hangUpOnAbort: options.hangUpOnAbort,
        onProgress: (progress) => {
          this.live.progress(record.callId, progress.phase, progress.record.transcript.at(-1));
          if (this.#ui && this.#ui.mode !== "tui") this.#refresh();
          options.onProgress?.(progress);
        },
      });
      if (this.#hungUp.has(record.callId) && finished.outcome !== "timed_out") finished.outcome = "hung_up";
      if (config.keepHistory && !(options.signal?.aborted && !options.hangUpOnAbort())) {
        await rememberCall(this.paths, { record: finished, purpose: options.purpose }).catch((error: unknown) =>
          this.notify(`The call is not in Recent calls: ${(error as Error).message}`, "warning"),
        );
      }
      return finished;
    } finally {
      this.#hangups.delete(record.callId);
      this.#hungUp.delete(record.callId);
      this.live.end(record.callId);
    }
  }

  /** Follows a call that pi can keep talking to. Its events go to the waiting tool, or to `deliver`. */
  openLine(record: CallRecord, ready: Ready, options: OpenLineOptions): Line {
    const line: Line = new Line({
      record,
      toOwner: options.toOwner,
      background: options.background,
      info: options.info ?? {},
      say: (message) => ready.client.addSystemMessage(record.callId, message),
      deliver: (event) => {
        if (event.kind !== "question") this.#lines.delete(record.callId);
        // The session is over. A call the user hung up on still reports how it ended.
        if (line.stop.signal.aborted && !line.hangUpOnStop) return;
        try {
          options.deliver(event);
        } catch (error) {
          this.notify(`pi-telnyx could not report the call: ${(error as Error).message}`, "error");
        }
      },
    });
    this.#lines.set(record.callId, line);
    this.follow(record, ready, {
      purpose: options.purpose,
      background: options.background,
      signal: line.stop.signal,
      hangUpOnAbort: () => line.hangUpOnStop,
      onProgress: (progress) => {
        if (progress.phase !== "ended") line.hear(progress.record.asks ?? []);
        line.onProgress?.(progress);
      },
    }).then(
      (finished) => line.finish({ kind: "finished", record: finished }),
      (error: unknown) => line.finish({ kind: "failed", error }),
    );
    return line;
  }

  /** The live call with this id. Never a guess, since the words would reach the wrong person. */
  findLine(callId: string): Line {
    const line = this.#lines.get(callId);
    if (line) return line;
    const lines = [...this.#lines.values()];
    if (lines.length === 0) throw new Error("That call has ended, so they did not hear this. No other call is live.");
    throw new Error(`No live call has this id, so nobody heard this. Live calls: ${lines.map((item) => `${item.record.callId} (${item.record.toName ?? formatNumber(item.record.to)})`).join(", ")}.`);
  }

  /** A tool read how the call ended. */
  closeLine(line: Line): void {
    this.#lines.delete(line.record.callId);
  }

  /** The agent finished its turn. Calls it no longer waits on report as messages, or end when the user stopped it. */
  releaseLines(stopped = false): void {
    for (const line of this.#lines.values()) {
      if (stopped) {
        line.hangUp();
        continue;
      }
      line.release();
      if (line.background) this.live.background(line.record.callId);
    }
  }

  /** Stops following background calls. Returns who was still on the line. The calls themselves continue. */
  stopWatching(): string[] {
    const live = this.live.list().filter((call) => call.background).map((call) => call.who);
    for (const line of this.#lines.values()) if (line.background) line.stop.abort();
    this.#lines.clear();
    return live;
  }

  async hangup(callId: string): Promise<void> {
    const hangup = this.#hangups.get(callId);
    if (!hangup) throw new Error("That call already ended.");
    // Marked first: the watch can see the call end before the hangup request returns.
    this.#hungUp.add(callId);
    try {
      await hangup();
    } catch (error) {
      this.#hungUp.delete(callId);
      throw error;
    }
  }

  #refresh(): void {
    const ui = this.#ui;
    if (!ui?.hasUI) return;
    if (ui.mode !== "tui") {
      ui.ui.setStatus(LIVE_KEY, liveStatus(this.live.list(), Date.now()));
      return;
    }
    if (this.live.size > 0 && !this.#widget) {
      ui.ui.setWidget(LIVE_KEY, liveWidget(this.live));
      this.#widget = true;
    } else if (this.live.size === 0 && this.#widget) {
      ui.ui.setWidget(LIVE_KEY, undefined);
      this.#widget = false;
    }
  }
}
