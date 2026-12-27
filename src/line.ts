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

/** A question without an answer yet. */
interface Pending {
  timer: ReturnType<typeof setTimeout>;
  /** pi has read it, so its next reply answers it. */
  read: boolean;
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
  /** Oldest first, by the id of the question. */
  readonly #pending = new Map<string, Pending>();
  #waiter: ((event: LineEvent) => void) | undefined;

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
      const giveUp = () => {
        this.#pending.delete(ask.id);
        void this.#options.say(NO_ANSWER).catch(() => undefined);
      };
      this.#pending.set(ask.id, { timer: setTimeout(giveUp, this.#options.answerWaitMs ?? ANSWER_WAIT_MS), read: false });
      this.#emit({ kind: "question", ask });
    }
  }

  finish(event: Exclude<LineEvent, { kind: "question" }>): void {
    this.#open = false;
    for (const { timer } of this.#pending.values()) clearTimeout(timer);
    this.#pending.clear();
    // Nobody is waiting for these answers anymore.
    this.#queue.length = 0;
    this.#emit(event);
  }

  /** Sends pi's words to the voice agent, which says them right away. */
  async reply(message: string): Promise<void> {
    if (!this.#open) throw new Error("The call has ended, so they did not hear this.");
    const answered = [...this.#pending].find(([, question]) => question.read);
    await this.#options.say(answerMessage(message));
    if (!answered) return;
    clearTimeout(answered[1].timer);
    this.#pending.delete(answered[0]);
  }

  /** The next question, or how the call ended. */
  next(): Promise<LineEvent> {
    const queued = this.#queue.shift();
    if (queued) return Promise.resolve(this.#read(queued));
    return new Promise((resolve) => {
      this.#waiter = resolve;
    });
  }

  /** The agent ended its turn without waiting for the call, so the rest arrives as messages. */
  release(): void {
    if (this.#background || this.#waiter) return;
    this.#background = true;
    this.hangUpOnStop = false;
    for (const event of this.#queue.splice(0)) this.#options.deliver(this.#read(event));
  }

  /** The user stopped pi while the call was live. How it ended still reaches pi, with the next prompt. */
  hangUp(): void {
    if (this.#background) return;
    this.#background = !this.#waiter;
    this.stop.abort();
  }

  #emit(event: LineEvent): void {
    const waiter = this.#waiter;
    this.#waiter = undefined;
    if (waiter) waiter(this.#read(event));
    else if (this.#background) this.#options.deliver(this.#read(event));
    else this.#queue.push(event);
  }

  #read(event: LineEvent): LineEvent {
    const question = event.kind === "question" ? this.#pending.get(event.ask.id) : undefined;
    if (question) question.read = true;
    return event;
  }
}
