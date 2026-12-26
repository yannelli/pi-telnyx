/** Minimal Telnyx REST v2 client. Endpoints and shapes: docs/telnyx-api.md. */

export class TelnyxError extends Error {
  override name = "TelnyxError";
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface DialRequest {
  texmlAppId: string;
  assistantId: string;
  from: string;
  to: string;
  variables: Record<string, string>;
  timeLimitSecs: number;
  ringSeconds: number;
  voicemail: boolean;
}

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
  text: string;
  at?: string;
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
  dynamicVariables: Record<string, string>;
}

export interface PhoneNumber {
  id: string;
  phoneNumber: string;
  connectionId?: string;
  connectionName?: string;
}

export interface TelnyxClientOptions {
  apiKey: string;
  baseUrl: string;
  timeoutMs?: number;
}

type Query = Record<string, string | number | undefined>;

const MESSAGE_PAGE_SIZE = 100;
const MAX_MESSAGE_PAGES = 20;

export class TelnyxClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;

  constructor(options: TelnyxClientOptions) {
    this.#apiKey = options.apiKey;
    this.#baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#timeoutMs = options.timeoutMs ?? 20_000;
  }

  /** POST /texml/ai_calls/{connection_id}. Returns the call id (the call control id). */
  async dialAssistant(request: DialRequest, signal?: AbortSignal): Promise<string> {
    const body: Record<string, unknown> = {
      From: request.from,
      To: request.to,
      AIAssistantId: request.assistantId,
      AIAssistantDynamicVariables: request.variables,
      TimeLimit: request.timeLimitSecs,
      Timeout: request.ringSeconds,
    };
    if (request.voicemail) {
      body.MachineDetection = "Enable";
      body.AsyncAmd = true;
      body.DetectionMode = "Premium";
    }
    const result = record(unwrap(await this.#request("POST", `/texml/ai_calls/${segment(request.texmlAppId)}`, { body, signal })));
    const callId = text(result.call_sid);
    if (!callId) throw new TelnyxError("Telnyx accepted the call but returned no call_sid.", 200);
    return callId;
  }

  /** GET /calls/{call_control_id}. Undefined when Telnyx does not know the call (yet or any more). */
  async getCall(callId: string, signal?: AbortSignal): Promise<CallStatus | undefined> {
    try {
      const call = record(unwrap(await this.#request("GET", `/calls/${segment(callId)}`, { signal })));
      return {
        isAlive: call.is_alive === true,
        endTime: text(call.end_time),
        durationSecs: typeof call.call_duration === "number" ? call.call_duration : undefined,
      };
    } catch (error) {
      if (error instanceof TelnyxError && (error.status === 404 || error.status === 422)) return undefined;
      throw error;
    }
  }

  /** POST /calls/{call_control_id}/actions/hangup. A call that already ended is not an error. */
  async hangup(callId: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.#request("POST", `/calls/${segment(callId)}/actions/hangup`, { body: {}, signal });
    } catch (error) {
      if (error instanceof TelnyxError && (error.status === 404 || error.status === 422)) return;
      throw error;
    }
  }

  /**
   * GET /ai/conversations for the assistant and callee created since `since`, newest first.
   * Conversation search is eventually consistent, so a new call can take a few seconds to appear.
   */
  async listConversations(
    query: { assistantId: string; to: string; since: Date },
    signal?: AbortSignal,
  ): Promise<Conversation[]> {
    const body = await this.#request("GET", "/ai/conversations", {
      query: {
        "metadata->assistant_id": `eq.${query.assistantId}`,
        "metadata->telnyx_end_user_target": `eq.${query.to}`,
        created_at: `gte.${query.since.toISOString()}`,
        order: "created_at.desc",
        limit: 20,
      },
      signal,
    });
    return list(body).map(toConversation).filter((item): item is Conversation => item !== undefined);
  }

  /** GET /ai/conversations/{id}/messages, all pages, oldest first. */
  async listMessages(conversationId: string, signal?: AbortSignal): Promise<ConversationMessage[]> {
    const messages: ConversationMessage[] = [];
    for (let page = 1; page <= MAX_MESSAGE_PAGES; page++) {
      const body = await this.#request("GET", `/ai/conversations/${segment(conversationId)}/messages`, {
        query: { "page[size]": MESSAGE_PAGE_SIZE, "page[number]": page },
        signal,
      });
      for (const item of list(body)) {
        const message = toMessage(item);
        if (message) messages.push(message);
      }
      const totalPages = Number(record(record(body).meta).total_pages ?? 1);
      if (!Number.isFinite(totalPages) || page >= totalPages) break;
    }
    return messages.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  }

  /** GET /ai/conversations/{id}/quality. Telnyx writes the record when the call ends. */
  async getQuality(conversationId: string, signal?: AbortSignal): Promise<CallQuality | undefined> {
    try {
      const quality = record(unwrap(await this.#request("GET", `/ai/conversations/${segment(conversationId)}/quality`, { signal })));
      if (!text(quality.ended_at) && !text(quality.end_reason)) return undefined;
      return {
        endReason: text(quality.end_reason),
        durationMs: typeof quality.duration_ms === "number" ? quality.duration_ms : undefined,
        userTurns: typeof quality.user_turn_count === "number" ? quality.user_turn_count : undefined,
        assistantTurns: typeof quality.assistant_turn_count === "number" ? quality.assistant_turn_count : undefined,
        endedAt: text(quality.ended_at),
      };
    } catch (error) {
      if (error instanceof TelnyxError && error.status === 404) return undefined;
      throw error;
    }
  }

  async listAssistants(signal?: AbortSignal): Promise<Assistant[]> {
    const body = await this.#request("GET", "/ai/assistants", { signal });
    return list(body).map(toAssistant).filter((item): item is Assistant => item !== undefined);
  }

  async getAssistant(id: string, signal?: AbortSignal): Promise<Assistant | undefined> {
    try {
      return toAssistant(unwrap(await this.#request("GET", `/ai/assistants/${segment(id)}`, { signal })));
    } catch (error) {
      if (error instanceof TelnyxError && error.status === 404) return undefined;
      throw error;
    }
  }

  async createAssistant(body: Record<string, unknown>, signal?: AbortSignal): Promise<Assistant> {
    const created = toAssistant(unwrap(await this.#request("POST", "/ai/assistants", { body, signal })));
    if (!created) throw new TelnyxError("Telnyx created the assistant but returned no id.", 200);
    return created;
  }

  /** Telnyx updates assistants with POST /ai/assistants/{id}. */
  async updateAssistant(id: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Assistant> {
    const updated = toAssistant(unwrap(await this.#request("POST", `/ai/assistants/${segment(id)}`, { body, signal })));
    if (!updated) throw new TelnyxError("Telnyx updated the assistant but returned no id.", 200);
    return updated;
  }

  async listPhoneNumbers(signal?: AbortSignal): Promise<PhoneNumber[]> {
    const body = await this.#request("GET", "/phone_numbers", { query: { "page[size]": 250 }, signal });
    return list(body)
      .map((item): PhoneNumber | undefined => {
        const number = record(item);
        const id = text(number.id);
        const phoneNumber = text(number.phone_number);
        if (!id || !phoneNumber) return undefined;
        return { id, phoneNumber, connectionId: text(number.connection_id), connectionName: text(number.connection_name) };
      })
      .filter((item): item is PhoneNumber => item !== undefined);
  }

  /** PATCH /phone_numbers/{id}: routes the number to a connection such as a TeXML application. */
  async assignNumber(numberId: string, connectionId: string, signal?: AbortSignal): Promise<void> {
    await this.#request("PATCH", `/phone_numbers/${segment(numberId)}`, { body: { connection_id: connectionId }, signal });
  }

  async #request(
    method: string,
    path: string,
    options: { query?: Query; body?: unknown; signal?: AbortSignal },
  ): Promise<unknown> {
    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const { signal, dispose } = withTimeout(options.signal, this.#timeoutMs);
    let response: Response;
    let raw: string;
    try {
      response = await fetch(url.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          Accept: "application/json",
          ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal,
      });
      raw = await response.text();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const reason = signal.aborted ? `no answer within ${Math.round(this.#timeoutMs / 1000)}s` : (error as Error).message;
      throw new TelnyxError(`Could not reach Telnyx (${method} ${path}): ${reason}`, 0);
    } finally {
      dispose();
    }

    const body = raw ? parseJson(raw) : undefined;
    if (!response.ok) {
      const { code, detail } = describeError(body, raw);
      throw new TelnyxError(`Telnyx ${response.status} on ${method} ${path}: ${detail}`, response.status, code);
    }
    return body;
  }
}

/** Keeps ":" of call control ids such as "v3:abc" readable in paths, as the Telnyx docs write them. */
function segment(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ":");
}

function withTimeout(outer: AbortSignal | undefined, ms: number): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort(outer?.reason);
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("timeout")), ms);
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    },
  };
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function describeError(body: unknown, raw: string): { code?: string; detail: string } {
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

function unwrap(body: unknown): unknown {
  const data = record(body).data;
  return typeof data === "object" && data !== null && !Array.isArray(data) ? data : body;
}

function list(body: unknown): unknown[] {
  const data = record(body).data;
  return Array.isArray(data) ? data : [];
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function toConversation(value: unknown): Conversation | undefined {
  const item = record(value);
  const id = text(item.id);
  if (!id) return undefined;
  return { id, createdAt: text(item.created_at) ?? "", metadata: record(item.metadata) };
}

function toMessage(value: unknown): ConversationMessage | undefined {
  const item = record(value);
  const role = item.role;
  if (role !== "user" && role !== "assistant" && role !== "tool") return undefined;
  const body = text(item.text)?.trim();
  if (!body) return undefined;
  return { role, text: body, at: text(item.sent_at) ?? text(item.created_at) };
}

function toAssistant(value: unknown): Assistant | undefined {
  const item = record(value);
  const id = text(item.id);
  if (!id) return undefined;
  const dynamicVariables: Record<string, string> = {};
  for (const [key, variable] of Object.entries(record(item.dynamic_variables))) {
    if (typeof variable === "string") dynamicVariables[key] = variable;
  }
  return {
    id,
    name: text(item.name) ?? id,
    instructions: typeof item.instructions === "string" ? item.instructions : "",
    greeting: text(item.greeting),
    texmlAppId: text(record(item.telephony_settings).default_texml_app_id),
    dynamicVariables,
  };
}
