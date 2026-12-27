import { NO_ANSWER, answerMessage, type Ask } from "./ask-pi.ts";
import type { CallProgress, CallRecord } from "./call.ts";
import type { PhoneCallDetails } from "./ui/render.ts";

/** How long the person waits for pi before the voice agent moves on. */
export const ANSWER_WAIT_MS = 25_000;

export type LineEvent = { kind: "question"; ask: Ask } | { kind: "finished"; record: CallRecord } | { kind: "failed"; error: unknown };

export interface LineOptions {
  record: CallRecord;
  /** The callee is the user, not a third party. */
  toOwner: boolean;
  background: boolean;
  /** Goes with every result and message about the call. */
  info: PhoneCallDetails;
  /** Sends a system message into the call. */
  say(message: string): Promise<void>;
  /** Hands an event to pi as a message, for events no tool is waiting for. */
  deliver(event: LineEvent): void;
  answerWaitMs?: number;
}

/**
 * One call that pi placed and can still talk to. A foreground call hands its events to the tool that waits for them.
 * Everything else reaches pi as messages.
 */
export class Line {
  readonly record: CallRecord;
  readonly toOwner: boolean;
  readonly info: PhoneCallDetails;
  readonly stop = new AbortController();
  /** Set by the tool that waits on the call, to draw its progress. */
  onProgress: ((progress: CallProgress) => void) | undefined;
  /** Whether stopping the watch ends the call. */
  hangUpOnStop: boolean;
  #background: boolean;
  #open = true;
  readonly #options: LineOptions;
  readonly #queue: LineEvent[] = [];
  readonly #seen = new Set<string>();
  #waiter: ((event: LineEvent) => void) | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: LineOptions) {
    this.record = options.record;
    this.toOwner = options.toOwner;
    this.info = options.info;
    this.#options = options;
    this.#background = options.background;
    this.hangUpOnStop = !options.background;
  }

  /** False once the call has ended. */
  get open(): boolean {
    return this.#open;
  }

  get background(): boolean {
    return this.#background;
  }

  /** Questions already asked are ignored, since every poll reads the whole transcript. */
  hear(asks: readonly Ask[]): void {
    for (const ask of asks) {
      if (this.#seen.has(ask.id)) continue;
      this.#seen.add(ask.id);
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.#options.say(NO_ANSWER).catch(() => undefined), this.#options.answerWaitMs ?? ANSWER_WAIT_MS);
      this.#emit({ kind: "question", ask });
    }
  }

  finish(event: Exclude<LineEvent, { kind: "question" }>): void {
    this.#open = false;
    clearTimeout(this.#timer);
    this.#emit(event);
  }

  /** Sends pi's words to the voice agent, which says them right away. */
  async reply(message: string): Promise<void> {
    if (!this.#open) throw new Error("The call has ended, so they did not hear this.");
    clearTimeout(this.#timer);
    await this.#options.say(answerMessage(message));
  }

  /** The next question, or how the call ended. */
  next(): Promise<LineEvent> {
    const queued = this.#queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => {
      this.#waiter = resolve;
    });
  }

  /** The agent ended its turn without waiting for the call, so the rest arrives as messages. */
  release(): void {
    if (this.#background || this.#waiter) return;
    this.#background = true;
    this.hangUpOnStop = false;
    for (const event of this.#queue.splice(0)) this.#options.deliver(event);
  }

  #emit(event: LineEvent): void {
    const waiter = this.#waiter;
    this.#waiter = undefined;
    if (waiter) waiter(event);
    else if (this.#background) this.#options.deliver(event);
    else this.#queue.push(event);
  }
}
