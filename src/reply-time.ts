import type { TelnyxHttp } from "./http.ts";
import { list, record, text } from "./shapes.ts";

/** One call's measurements from Telnyx. */
export interface CallSpeed {
  versionId?: string;
  /** From the end of the person's speech to the start of the reply. */
  medianMs: number;
  slowMs?: number;
}

const RECENT_CALLS = 20;

/** GET /ai/conversations/quality. Calls without a reply have no time and are left out. */
export async function loadCallSpeeds(http: TelnyxHttp, assistantId: string): Promise<CallSpeed[]> {
  const body = await http.request("GET", "/ai/conversations/quality", { query: { assistant_id: assistantId, "page[size]": RECENT_CALLS } });
  return list(body)
    .map((value): CallSpeed | undefined => {
      const item = record(value);
      if (typeof item.response_latency_p50_ms !== "number") return undefined;
      return {
        versionId: text(item.assistant_version_id),
        medianMs: item.response_latency_p50_ms,
        slowMs: typeof item.response_latency_p95_ms === "number" ? item.response_latency_p95_ms : undefined,
      };
    })
    .filter((speed): speed is CallSpeed => speed !== undefined);
}

/** How long the voice agent takes to reply, measured on calls with the current settings when there are any. */
export function describeReplyTime(speeds: readonly CallSpeed[], versionId: string | undefined): string {
  if (speeds.length === 0) return "Reply time: Telnyx measures it on each call. No calls yet.";
  const current = speeds.filter((speed) => speed.versionId !== undefined && speed.versionId === versionId);
  const used = current.length > 0 ? current : speeds;
  const slow = used.map((speed) => speed.slowMs).filter((ms): ms is number => ms !== undefined);
  const calls = used.length === 1 ? "1 call" : `${used.length} calls`;
  const which = current.length > 0 ? `${calls} with these settings` : `your last ${calls}, before the latest change`;
  return `Replies in about ${secs(median(used.map((speed) => speed.medianMs)))}${slow.length > 0 ? `, ${secs(median(slow))} at the slow end` : ""} (${which})`;
}

/** How long the model and the voice each take to answer a tiny request from this computer. */
export interface SpeedTest {
  modelMs: number;
  voiceMs: number;
}

export async function testSpeed(http: TelnyxHttp, model: string, voice: string): Promise<SpeedTest> {
  const time = async (path: string, body: Record<string, unknown>) => {
    const started = Date.now();
    await http.request("POST", path, { body });
    return Date.now() - started;
  };
  // One at a time, so the two requests do not slow each other down.
  const modelMs = await time("/ai/openai/chat/completions", { model, messages: [{ role: "user", content: "Say OK." }], max_tokens: 1 });
  const voiceMs = await time("/text-to-speech/speech", { voice, text: "OK.", output_type: "base64_output" });
  return { modelMs, voiceMs };
}

export function secs(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}
