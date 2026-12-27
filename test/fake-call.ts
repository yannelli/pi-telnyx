import { ASK_TOOL } from "../src/ask-pi.ts";
import { mockTelnyx, type MockTelnyx } from "./mock-telnyx.ts";

const NOW = () => new Date().toISOString();

/** Telnyx with one call on it. The test moves the call along by changing `messages` and `ended`. */
export class FakeCall {
  messages: unknown[] = [];
  ended = false;
  toolAttached = false;
  toolFails = false;
  onAssistant = () => {};

  asks(id: string, question: string): void {
    const call = { id, type: "function", function: { name: ASK_TOOL, arguments: JSON.stringify({ question_for_pi: question }) } };
    this.messages.push({ role: "assistant", text: null, tool_calls: [call], sent_at: NOW() });
  }

  serve(): Promise<MockTelnyx> {
    return mockTelnyx(({ method, path }) => {
      const data = (value: unknown) => ({ body: { data: value } });
      if (path === "/v2/ai/assistants/assistant-1") {
        this.onAssistant();
        const tools = this.toolAttached ? [{ type: "update_dynamic_variables", shared: true, update_dynamic_variables: { name: ASK_TOOL } }] : [];
        return { body: { id: "assistant-1", name: "pi-telnyx voice agent", tools, telephony_settings: { time_limit_secs: 600, recording_settings: { enabled: false } } } };
      }
      if (path === "/v2/ai/tools" && this.toolFails) return { status: 403, body: { errors: [{ title: "Forbidden" }] } };
      if (path === "/v2/ai/tools") return method === "GET" ? data([]) : { body: { id: "tool-1" } };
      if (path === "/v2/ai/assistants/assistant-1/tools/tool-1") {
        this.toolAttached = method === "PUT";
        return { body: {} };
      }
      if (path === "/v2/texml/ai_calls/app-1") return { body: { call_sid: "v3:call" } };
      if (path === "/v2/calls/v3:call") return data(this.ended ? { is_alive: false, end_time: NOW() } : { is_alive: true });
      if (path === "/v2/ai/conversations") return data([{ id: "conv-1", created_at: NOW(), metadata: { call_control_id: "v3:call" } }]);
      if (path.endsWith("/messages")) return data(this.messages);
      if (path.endsWith("/quality")) return this.ended ? data({ ended_at: NOW(), end_reason: "assistant_hangup", duration_ms: 42_000 }) : undefined;
      if (path.includes("/actions/")) return data({ result: "ok" });
      return undefined;
    });
  }
}
