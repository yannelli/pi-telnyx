import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { watchCall, type CallProgress, type CallRecord } from "./call.ts";
import type { ConfigPaths } from "./config.ts";
import { formatNumber } from "./phone.ts";
import { explainFailure, type Ready } from "./ready.ts";
import { rememberCall } from "./store.ts";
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
  hangUpOnAbort: boolean;
  onProgress?: (progress: CallProgress) => void;
}

/** State shared by the tool and the command: live calls, their widget, hangups, and history. */
export class Runtime {
  readonly paths: ConfigPaths;
  readonly live = new LiveCalls();
  /** Background watches, stopped on session_shutdown. */
  readonly watches = new Set<AbortController>();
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
      if (config.keepHistory && !(options.signal?.aborted && !options.hangUpOnAbort)) {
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

  /** Follows a call without blocking. Handlers do not run when session_shutdown stops the watch. */
  followInBackground(
    record: CallRecord,
    ready: Ready,
    purpose: string,
    handlers: { done: (finished: CallRecord) => void; failed: (error: unknown) => void },
  ): void {
    const controller = new AbortController();
    this.watches.add(controller);
    const report = (run: () => void) => {
      if (controller.signal.aborted) return;
      try {
        run();
      } catch (error) {
        this.notify(`pi-telnyx could not report the call: ${(error as Error).message}`, "error");
      }
    };
    this.follow(record, ready, { purpose, background: true, signal: controller.signal, hangUpOnAbort: false })
      .then(
        (finished) => report(() => handlers.done(finished)),
        (error: unknown) => report(() => handlers.failed(error)),
      )
      .finally(() => this.watches.delete(controller));
  }

  /** Stops every background watch. Returns who was still on the line. The calls themselves continue. */
  stopWatching(): string[] {
    const live = this.live.list().filter((call) => call.background).map((call) => call.who);
    for (const controller of this.watches) controller.abort();
    this.watches.clear();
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
