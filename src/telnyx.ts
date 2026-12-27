/** Minimal Telnyx REST v2 client. Endpoints and shapes: docs/telnyx-api.md. */
import { TelnyxError, TelnyxHttp, segment } from "./http.ts";
import {
  list,
  record,
  text,
  toAssistant,
  toConversation,
  toMessage,
  toRecording,
  toVoice,
  unwrap,
  type Assistant,
  type CallQuality,
  type CallStatus,
  type Conversation,
  type ConversationMessage,
  type PhoneNumber,
  type Recording,
  type Voice,
} from "./shapes.ts";

export type * from "./shapes.ts";
export { TelnyxError } from "./http.ts";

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

const MESSAGE_PAGE_SIZE = 100;
const MAX_MESSAGE_PAGES = 20;

export class TelnyxClient extends TelnyxHttp {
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
    const result = record(unwrap(await this.request("POST", `/texml/ai_calls/${segment(request.texmlAppId)}`, { body, signal })));
    const callId = text(result.call_sid);
    if (!callId) throw new TelnyxError("Telnyx accepted the call but returned no call_sid.", 200);
    return callId;
  }

  /** POST /calls/{id}/actions/ai_assistant_add_messages. The voice agent reacts to it right away. */
  async addSystemMessage(callId: string, content: string): Promise<void> {
    await this.request("POST", `/calls/${segment(callId)}/actions/ai_assistant_add_messages`, {
      body: { messages: [{ role: "system", content }], trigger_response: true },
    });
  }

  /** GET /calls/{call_control_id}. Undefined when Telnyx does not know the call (yet or any more). */
  async getCall(callId: string, signal?: AbortSignal): Promise<CallStatus | undefined> {
    try {
      const call = record(unwrap(await this.request("GET", `/calls/${segment(callId)}`, { signal })));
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
      await this.request("POST", `/calls/${segment(callId)}/actions/hangup`, { body: {}, signal });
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
    const body = await this.request("GET", "/ai/conversations", {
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
      const body = await this.request("GET", `/ai/conversations/${segment(conversationId)}/messages`, {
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
      const quality = record(unwrap(await this.request("GET", `/ai/conversations/${segment(conversationId)}/quality`, { signal })));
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
    const body = await this.request("GET", "/ai/assistants", { signal });
    return list(body).map(toAssistant).filter((item): item is Assistant => item !== undefined);
  }

  async getAssistant(id: string, signal?: AbortSignal): Promise<Assistant | undefined> {
    try {
      return toAssistant(unwrap(await this.request("GET", `/ai/assistants/${segment(id)}`, { signal })));
    } catch (error) {
      if (error instanceof TelnyxError && error.status === 404) return undefined;
      throw error;
    }
  }

  async createAssistant(body: Record<string, unknown>, signal?: AbortSignal): Promise<Assistant> {
    const created = toAssistant(unwrap(await this.request("POST", "/ai/assistants", { body, signal })));
    if (!created) throw new TelnyxError("Telnyx created the assistant but returned no id.", 200);
    return created;
  }

  /** Telnyx updates assistants with POST /ai/assistants/{id}. */
  async updateAssistant(id: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Assistant> {
    const updated = toAssistant(unwrap(await this.request("POST", `/ai/assistants/${segment(id)}`, { body, signal })));
    if (!updated) throw new TelnyxError("Telnyx updated the assistant but returned no id.", 200);
    return updated;
  }

  /** GET /text-to-speech/voices. ElevenLabs voices are missing, since Telnyx lists them only with an ElevenLabs key. */
  async listVoices(signal?: AbortSignal): Promise<Voice[]> {
    const voices = record(await this.request("GET", "/text-to-speech/voices", { signal })).voices;
    return (Array.isArray(voices) ? voices : []).map(toVoice).filter((item): item is Voice => item !== undefined);
  }

  /** POST /text-to-speech/speech. Returns MP3 audio. */
  async speak(voice: string, words: string, signal?: AbortSignal): Promise<Uint8Array> {
    const body = record(
      await this.request("POST", "/text-to-speech/speech", { body: { voice, text: words, output_type: "base64_output" }, signal }),
    );
    const audio = text(body.base64_audio) ?? text(record(body.data).base64_audio);
    if (!audio) throw new TelnyxError("Telnyx returned no audio for this voice.", 200);
    return Buffer.from(audio, "base64");
  }

  /** GET /recordings for one call. Undefined until Telnyx has finished the file, or when the call was not recorded. */
  async findRecording(callId: string, signal?: AbortSignal): Promise<Recording | undefined> {
    const body = await this.request("GET", "/recordings", { query: { "filter[call_control_id]": callId }, signal });
    return list(body).map(toRecording).find((item) => item !== undefined);
  }

  /** DELETE /recordings/{id}. A recording that is already gone is not an error. */
  async deleteRecording(id: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.request("DELETE", `/recordings/${segment(id)}`, { signal });
    } catch (error) {
      if (error instanceof TelnyxError && error.status === 404) return;
      throw error;
    }
  }

  async listPhoneNumbers(signal?: AbortSignal): Promise<PhoneNumber[]> {
    const body = await this.request("GET", "/phone_numbers", { query: { "page[size]": 250 }, signal });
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
    await this.request("PATCH", `/phone_numbers/${segment(numberId)}`, { body: { connection_id: connectionId }, signal });
  }
}
