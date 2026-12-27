import { readAsks, type Ask } from "./ask-pi.ts";
import { TelnyxError, type CallQuality, type CallStatus, type Conversation, type ConversationMessage, type TelnyxClient } from "./telnyx.ts";

export type CallPhase = "dialing" | "connected" | "ended";

export type CallOutcome =
  /** The callee spoke at least once. */
  | "completed"
  /** The call connected but the callee never spoke: voicemail or silence. */
  | "no_response"
  /** Busy, no answer, rejected, or failed before anyone picked up. */
  | "not_answered"
  /** The pi agent or the user stopped the call. */
  | "hung_up"
  /** The call outlived the watch deadline. */
  | "timed_out";

export interface TranscriptLine {
  speaker: "agent" | "callee";
  text: string;
  at?: string;
}

export interface CallRecord {
  callId: string;
  to: string;
  toName?: string;
  from: string;
  questions: string[];
  startedAt: string;
  endedAt?: string;
  outcome?: CallOutcome;
  /** Telnyx quality end_reason: assistant_hangup, user_hangup, timeout, transfer, error, or other. */
  endReason?: string;
  durationSecs?: number;
  conversationId?: string;
  /** Telnyx was set to record the call. */
  recorded?: true;
  /** The voice agent can ask pi questions on this call. */
  asksPi?: true;
  asks?: Ask[];
  transcript: TranscriptLine[];
  /** Something the reader must know, such as a hangup that failed. */
  warning?: string;
}

export interface CallProgress {
  phase: CallPhase;
  elapsedSecs: number;
  record: CallRecord;
}

export type CallClient = Pick<TelnyxClient, "dialAssistant" | "getCall" | "hangup" | "listConversations" | "listMessages" | "getQuality">;

export interface Timings {
  pollMs: number;
  /** Between polls while the voice agent may ask pi something, since a person is waiting. */
  askPollMs: number;
  /** How long after the ring timeout a call may take to connect before it counts as not answered. */
  answerGraceMs: number;
  /** How long to look for a conversation after the call ended. Conversation search is eventually consistent. */
  endGraceMs: number;
  /** How long to wait for the quality record after the call ended. */
  qualityGraceMs: number;
  /** Extra time past ring plus talk time before the watch gives up. */
  deadlineSlackMs: number;
  hangupTimeoutMs: number;
}

export const DEFAULT_TIMINGS: Timings = {
  pollMs: 2_500,
  askPollMs: 1_000,
  answerGraceMs: 45_000,
  endGraceMs: 8_000,
  qualityGraceMs: 20_000,
  deadlineSlackMs: 120_000,
  hangupTimeoutMs: 3_000,
};

export interface WatchOptions {
  client: CallClient;
  assistantId: string;
  ringSeconds: number;
  maxMinutes: number;
  /** Aborting stops the watch. It also hangs up when `hangUpOnAbort` says so. */
  signal?: AbortSignal;
  hangUpOnAbort: () => boolean;
  onProgress?: (progress: CallProgress) => void;
  timings?: Partial<Timings>;
}

export interface StartRequest {
  client: CallClient;
  assistantId: string;
  texmlAppId: string;
  from: string;
  to: string;
  toName?: string;
  questions: string[];
  variables: Record<string, string>;
  ringSeconds: number;
  maxMinutes: number;
  voicemail: boolean;
}

/** Places the call. The record's clock starts before the dial, since Telnyx creates the conversation after it. */
export async function startCall(request: StartRequest): Promise<CallRecord> {
  const startedAt = new Date().toISOString();
  const callId = await request.client.dialAssistant({
    texmlAppId: request.texmlAppId,
    assistantId: request.assistantId,
    from: request.from,
    to: request.to,
    variables: request.variables,
    timeLimitSecs: request.maxMinutes * 60,
    ringSeconds: request.ringSeconds,
    voicemail: request.voicemail,
  });
  return {
    callId,
    to: request.to,
    toName: request.toName,
    from: request.from,
    questions: request.questions,
    startedAt,
    transcript: [],
  };
}

const MAX_CONSECUTIVE_FAILURES = 5;

/** The conversation search compares Telnyx's clock with ours, so it starts a minute early. */
const CLOCK_SKEW_MS = 60_000;

/** Conversations a watch has used this session, so a later call to the same number never reuses a transcript. */
const claimedConversations = new Set<string>();

/** Polls Telnyx until the call ends and fills in the record's outcome and transcript. */
export async function watchCall(record: CallRecord, options: WatchOptions): Promise<CallRecord> {
  const timings = { ...DEFAULT_TIMINGS, ...options.timings };
  const { client, signal } = options;
  const started = Date.parse(record.startedAt);
  const answerDeadline = started + options.ringSeconds * 1000 + timings.answerGraceMs;
  const hardDeadline = started + (options.ringSeconds + options.maxMinutes * 60) * 1000 + timings.deadlineSlackMs;

  let conversation: Conversation | undefined;
  let status: CallStatus | undefined;
  let quality: CallQuality | undefined;
  let endedSeenAt: number | undefined;
  let failures = 0;
  let poll = 0;

  const emit = (phase: CallPhase) =>
    options.onProgress?.({ phase, elapsedSecs: Math.round((Date.now() - started) / 1000), record });

  emit("dialing");
  while (true) {
    if (signal?.aborted) return stopCall(record, options, timings);

    try {
      status = await client.getCall(record.callId, signal);
      const callEnded = status !== undefined && !status.isAlive && status.endTime !== undefined;
      if (callEnded) endedSeenAt ??= Date.now();

      if (!conversation) {
        const candidates = await client.listConversations(
          { assistantId: options.assistantId, to: record.to, since: new Date(started - CLOCK_SKEW_MS) },
          signal,
        );
        conversation = pickConversation(candidates, record.callId);
        if (conversation) claimedConversations.add(conversation.id);
      }
      if (conversation) {
        record.conversationId = conversation.id;
        // Quality first: once it exists the call is over, so the messages read after it are complete.
        if (callEnded || status === undefined || poll % 4 === 3) {
          quality = await client.getQuality(conversation.id, signal);
        }
        const messages = await client.listMessages(conversation.id, signal);
        record.transcript = toTranscript(messages);
        if (record.asksPi) record.asks = readAsks(messages);
      }
      failures = 0;
    } catch (error) {
      if (signal?.aborted) return stopCall(record, options, timings);
      if (!isTransient(error) || ++failures >= MAX_CONSECUTIVE_FAILURES) throw error;
    }

    const now = Date.now();
    emit(conversation ? (quality || endedSeenAt ? "ended" : "connected") : "dialing");

    if (quality) return finish(record, "answered", quality, status);
    if (endedSeenAt !== undefined) {
      if (!conversation && now - endedSeenAt >= timings.endGraceMs) return finish(record, "not_answered", undefined, status);
      if (conversation && now - endedSeenAt >= timings.qualityGraceMs) return finish(record, "answered", undefined, status);
    }
    if (!conversation && !status?.isAlive && now >= answerDeadline) return finish(record, "not_answered", undefined, status);
    if (now >= hardDeadline) return finish(record, "timed_out", quality, status);

    poll++;
    await sleep(record.asksPi && conversation ? timings.askPollMs : timings.pollMs, signal);
  }
}

function finish(
  record: CallRecord,
  how: "answered" | "not_answered" | "timed_out",
  quality: CallQuality | undefined,
  status: CallStatus | undefined,
): CallRecord {
  record.endedAt = quality?.endedAt ?? status?.endTime ?? new Date().toISOString();
  record.endReason = quality?.endReason;
  record.durationSecs =
    quality?.durationMs !== undefined ? Math.round(quality.durationMs / 1000) : status?.durationSecs;
  if (how === "answered") {
    record.outcome = record.transcript.some((line) => line.speaker === "callee") ? "completed" : "no_response";
  } else {
    record.outcome = how;
  }
  return record;
}

async function stopCall(record: CallRecord, options: WatchOptions, timings: Timings): Promise<CallRecord> {
  if (options.hangUpOnAbort()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timings.hangupTimeoutMs);
    try {
      await options.client.hangup(record.callId, controller.signal);
    } catch (error) {
      record.warning = `The hangup request failed (${(error as Error).message}). The call may still be live until Telnyx's time limit ends it.`;
    } finally {
      clearTimeout(timer);
    }
  }
  record.outcome = "hung_up";
  record.endedAt = new Date().toISOString();
  return record;
}

/** Prefers the conversation Telnyx tagged with this call id, then the newest one no earlier watch used. */
export function pickConversation(candidates: Conversation[], callId: string): Conversation | undefined {
  const tag = (item: Conversation) => item.metadata.call_control_id;
  const exact = candidates.find((item) => tag(item) === callId);
  return exact ?? candidates.find((item) => !claimedConversations.has(item.id) && !isOtherCall(tag(item), callId));
}

/** Two call control ids, such as "v3:abc", can be compared. A tag in another format proves nothing. */
function isOtherCall(tag: unknown, callId: string): boolean {
  const version = (id: string) => /^v\d+:/.exec(id)?.[0];
  return typeof tag === "string" && tag !== callId && version(tag) !== undefined && version(tag) === version(callId);
}

export function toTranscript(messages: ConversationMessage[]): TranscriptLine[] {
  return messages
    .filter((message) => message.role !== "tool" && message.text !== "")
    .map((message) => ({
      speaker: message.role === "user" ? ("callee" as const) : ("agent" as const),
      text: message.text,
      at: message.at,
    }));
}

function isTransient(error: unknown): boolean {
  if (!(error instanceof TelnyxError)) return false;
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
