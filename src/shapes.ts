/** Telnyx responses as the types pi-telnyx uses. */

export interface CallStatus {
  isAlive: boolean;
  endTime?: string;
  durationSecs?: number;
}

export interface Conversation {
  id: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}

export interface ConversationMessage {
  role: "user" | "assistant" | "tool";
  /** Empty when the message only calls tools. */
  text: string;
  at?: string;
  toolCalls?: ToolCall[];
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface CallQuality {
  endReason?: string;
  durationMs?: number;
  userTurns?: number;
  assistantTurns?: number;
  endedAt?: string;
}

export interface Assistant {
  id: string;
  name: string;
  instructions: string;
  greeting?: string;
  texmlAppId?: string;
  dynamicVariables: Record<string, unknown>;
  /** Telnyx records assistant calls unless the assistant turns it off. */
  recordsCalls: boolean;
  settings: AssistantSettings;
  models: AssistantModels;
  /** The version that takes calls now. Quality records name the version they measured. */
  versionId?: string;
  /** The function names of its tools. */
  toolNames: string[];
}

/** The language model fields of an assistant, as Telnyx returned them. */
export interface AssistantModels {
  model?: string;
  llm_api_key_ref?: string;
  external_llm?: Record<string, unknown>;
  fallback_config?: Record<string, unknown>;
}

/** The parts of an assistant that /telnyx voice edits, as Telnyx returned them. */
export interface AssistantSettings {
  voice_settings: Record<string, unknown>;
  telephony_settings: Record<string, unknown>;
  transcription: Record<string, unknown>;
  interruption_settings: Record<string, unknown>;
}

export interface Voice {
  /** What voice_settings.voice takes, such as Telnyx.KokoroTTS.af_heart. */
  id: string;
  name: string;
  provider: string;
  language?: string;
  accent?: string;
  gender?: string;
  /** Not in Telnyx's list as of 2026-12-26. Read when it appears. */
  age?: string;
}

export interface Recording {
  id: string;
  url: string;
  durationSecs?: number;
}

export interface PhoneNumber {
  id: string;
  phoneNumber: string;
  connectionId?: string;
  connectionName?: string;
}

export function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function describeError(body: unknown, raw: string): { code?: string; detail: string } {
  const errors = record(body).errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = record(errors[0]);
    const parts = [text(first.title), text(first.detail)].filter(Boolean);
    return { code: text(first.code), detail: parts.join(": ") || "request failed" };
  }
  const detail = record(body).detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = record(detail[0]);
    const where = Array.isArray(first.loc) ? first.loc.join(".") : "";
    return { detail: [where, text(first.msg)].filter(Boolean).join(": ") || "validation failed" };
  }
  if (typeof detail === "string") return { detail };
  return { detail: raw.slice(0, 200) || "request failed" };
}

export function unwrap(body: unknown): unknown {
  const data = record(body).data;
  return typeof data === "object" && data !== null && !Array.isArray(data) ? data : body;
}

export function list(body: unknown): unknown[] {
  const data = record(body).data;
  return Array.isArray(data) ? data : [];
}

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Undefined for null and for empty objects, which Telnyx returns for unset sections. */
function optionalRecord(value: unknown): Record<string, unknown> | undefined {
  const item = record(value);
  return Object.values(item).some((field) => field !== null) ? item : undefined;
}

export function toConversation(value: unknown): Conversation | undefined {
  const item = record(value);
  const id = text(item.id);
  if (!id) return undefined;
  return { id, createdAt: text(item.created_at) ?? "", metadata: record(item.metadata) };
}

export function toMessage(value: unknown): ConversationMessage | undefined {
  const item = record(value);
  const role = item.role;
  if (role !== "user" && role !== "assistant" && role !== "tool") return undefined;
  const body = text(item.text)?.trim() ?? "";
  const toolCalls = (Array.isArray(item.tool_calls) ? item.tool_calls : []).map(toToolCall).filter((call): call is ToolCall => call !== undefined);
  if (!body && toolCalls.length === 0) return undefined;
  return { role, text: body, at: text(item.sent_at) ?? text(item.created_at), ...(toolCalls.length > 0 ? { toolCalls } : {}) };
}

function toToolCall(value: unknown): ToolCall | undefined {
  const item = record(value);
  const call = record(item.function);
  const id = text(item.id);
  const name = text(call.name);
  if (!id || !name) return undefined;
  return { id, name, arguments: record(typeof call.arguments === "string" ? parseJson(call.arguments) : call.arguments) };
}

/** A tool's function name, which sits under the key named by its type. */
function toolName(value: unknown): string | undefined {
  const item = record(value);
  return text(record(item[text(item.type) ?? ""]).name);
}

export function toAssistant(value: unknown): Assistant | undefined {
  const item = record(value);
  const id = text(item.id);
  if (!id) return undefined;
  return {
    id,
    name: text(item.name) ?? id,
    instructions: typeof item.instructions === "string" ? item.instructions : "",
    greeting: text(item.greeting),
    texmlAppId: text(record(item.telephony_settings).default_texml_app_id),
    dynamicVariables: record(item.dynamic_variables),
    recordsCalls: record(record(item.telephony_settings).recording_settings).enabled !== false,
    settings: {
      voice_settings: record(item.voice_settings),
      telephony_settings: record(item.telephony_settings),
      transcription: record(item.transcription),
      interruption_settings: record(item.interruption_settings),
    },
    models: {
      model: text(item.model),
      llm_api_key_ref: text(item.llm_api_key_ref),
      external_llm: optionalRecord(item.external_llm),
      fallback_config: optionalRecord(item.fallback_config),
    },
    versionId: text(item.version_id),
    toolNames: (Array.isArray(item.tools) ? item.tools : []).map(toolName).filter((name): name is string => name !== undefined),
  };
}

export function toVoice(value: unknown): Voice | undefined {
  const item = record(value);
  const id = text(item.id);
  const provider = text(item.provider);
  if (!id || !provider) return undefined;
  const full = id.toLowerCase().startsWith(`${provider.toLowerCase()}.`) ? id : `${provider}.${id}`;
  return { id: full, name: text(item.name) ?? id, provider, language: text(item.language), accent: text(item.accent), gender: text(item.gender), age: text(item.age) };
}

export function toRecording(value: unknown): Recording | undefined {
  const item = record(value);
  const urls = record(item.download_urls);
  const id = text(item.id);
  const url = text(urls.mp3) ?? text(urls.wav);
  if (!id || !url) return undefined;
  return { id, url, durationSecs: typeof item.duration_millis === "number" ? item.duration_millis / 1000 : undefined };
}
