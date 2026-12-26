import type { CallRecord } from "./call.ts";
import { ConfigError, isRecord, readJson, writePrivateJson, type ConfigPaths } from "./config.ts";

/** One finished call as /telnyx lists it. */
export interface CallEntry {
  record: CallRecord;
  purpose: string;
}

export interface StoreData {
  /** The first-run hint was shown. */
  welcomed: boolean;
  /** Newest first. */
  calls: CallEntry[];
}

export const HISTORY_LIMIT = 50;

/** Serializes writes, so two calls that end together do not drop each other's entry. */
let queue: Promise<unknown> = Promise.resolve();

export async function loadStore(paths: ConfigPaths): Promise<StoreData> {
  const raw = await readJson(paths.state);
  if (raw === undefined) return { welcomed: false, calls: [] };
  if (!isRecord(raw)) throw new ConfigError(`${paths.state} must hold a JSON object.`);
  const calls = Array.isArray(raw.calls) ? raw.calls.filter(isCallEntry) : [];
  return { welcomed: raw.welcomed === true, calls };
}

export function updateStore(paths: ConfigPaths, change: (data: StoreData) => StoreData): Promise<StoreData> {
  const next = queue.then(async () => {
    const updated = change(await loadStore(paths));
    await writePrivateJson(paths.state, updated);
    return updated;
  });
  queue = next.catch(() => undefined);
  return next;
}

export function rememberCall(paths: ConfigPaths, entry: CallEntry): Promise<StoreData> {
  return updateStore(paths, (data) => ({
    ...data,
    calls: [entry, ...data.calls.filter((item) => item.record.callId !== entry.record.callId)].slice(0, HISTORY_LIMIT),
  }));
}

export function forgetCalls(paths: ConfigPaths): Promise<StoreData> {
  return updateStore(paths, (data) => ({ ...data, calls: [] }));
}

export function markWelcomed(paths: ConfigPaths): Promise<StoreData> {
  return updateStore(paths, (data) => ({ ...data, welcomed: true }));
}

function isCallEntry(value: unknown): value is CallEntry {
  if (!isRecord(value) || typeof value.purpose !== "string" || !isRecord(value.record)) return false;
  const record = value.record;
  return (
    typeof record.callId === "string" &&
    typeof record.to === "string" &&
    typeof record.startedAt === "string" &&
    Array.isArray(record.questions) &&
    record.questions.every((question) => typeof question === "string") &&
    Array.isArray(record.transcript) &&
    record.transcript.every((line) => isRecord(line) && typeof line.text === "string" && (line.speaker === "agent" || line.speaker === "callee"))
  );
}
