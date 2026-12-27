# Telnyx API notes

pi-telnyx uses the Telnyx REST API v2 (`https://api.telnyx.com/v2`, Bearer auth). The docs below were read on 2026-12-26.

## Placing a call

`POST /texml/ai_calls/{connection_id}` ([reference](https://developers.telnyx.com/api-reference/texml-rest-commands/initiate-an-outbound-ai-call)). `connection_id` is the assistant's TeXML application, `telephony_settings.default_texml_app_id`, which Telnyx creates with the assistant.

| Field | Value |
| --- | --- |
| `From`, `To` | E.164 numbers. `From` must be a number on the TeXML application. |
| `AIAssistantId` | The stored assistant. Telnyx warms it up before dialing. |
| `AIAssistantDynamicVariables` | `call_instructions` and `call_greeting`, both strings |
| `TimeLimit` | `maxMinutes * 60`, 30 to 14400 |
| `Timeout` | `ringSeconds`, 5 to 120 |
| `MachineDetection`, `AsyncAmd`, `DetectionMode` | `Enable`, `true`, `Premium` when `voicemail` is on, as Telnyx recommends for assistants |

The response has `call_sid`, a call control id such as `v3:…`. `Twiml`, `Texml`, and `Url` are rejected with 422.

## The stored assistant

`POST /ai/assistants` ([reference](https://developers.telnyx.com/api-reference/assistants/create-an-assistant)) with `instructions: "{{call_instructions}}"`, `greeting: "{{call_greeting}}"`, `enabled_features: ["telephony"]`, `model: "zai-org/GLM-5.3-Flash"`, `transcription.model: "deepgram/flux"` ([Choosing models](https://developers.telnyx.com/docs/inference/ai-assistants/choosing-models)), a `hangup` tool, and `telephony_settings.voicemail_detection.on_voicemail_detected.action: "leave_message_and_stop_assistant"` with a prompt message. `dynamic_variables` holds the fallback text for inbound calls.

API values in `AIAssistantDynamicVariables` take precedence over the assistant's defaults ([Dynamic variables](https://developers.telnyx.com/docs/inference/ai-assistants/dynamic-variables)). Variables can appear in the instructions, the greeting, and tools. Unresolved variables stay as raw `{{name}}` text, so the fallbacks matter.

Setup sends `voice_settings.voice` from `GET /text-to-speech/voices`. The Telnyx docs list `Telnyx.Ultra.Clara`, but on 2026-12-26 a create request with it returned `400 Voice not found`. When Telnyx rejects a listed voice, setup tries up to three and then sends none.

An existing assistant is updated with `POST /ai/assistants/{id}` and only `instructions`, `greeting`, and `dynamic_variables` (its own variables plus the two fallbacks). A sent `tools` array would replace its tools.

On TeXML, the call hangs up when the assistant stops, because nothing follows `<Connect><AIAssistant>` in the default document ([Attach an AI Assistant to a call](https://developers.telnyx.com/docs/voice/programmable-voice/ai-assistant-start)).

## Following a call without webhooks

Telnyx sends status and conversation callbacks, but those need a public URL. pi-telnyx polls instead, every 2.5 seconds:

| Request | Use |
| --- | --- |
| `GET /calls/{call_control_id}` ([reference](https://developers.telnyx.com/api-reference/call-information/retrieve-a-call-status)) | `is_alive`, and `end_time` once the call ended. 404 and 422 mean the call is unknown. |
| `GET /ai/conversations?metadata->assistant_id=eq.…&metadata->telnyx_end_user_target=eq.…&created_at=gte.…&order=created_at.desc` ([reference](https://developers.telnyx.com/api-reference/conversations/list-conversations)) | The conversation of the call. PostgREST filters. The watch prefers `metadata.call_control_id` equal to the call id, then the newest conversation no other watch owns. |
| `GET /ai/conversations/{id}/messages?page[size]=100&page[number]=n` ([reference](https://developers.telnyx.com/api-reference/conversations/get-conversation-messages)) | Transcript lines: `role` `user`, `assistant`, or `tool`, with `text` and `sent_at` |
| `GET /ai/conversations/{id}/quality` ([Call quality signals](https://developers.telnyx.com/docs/inference/ai-insights/call-quality)) | Written when the call ends: `end_reason`, `duration_ms`, turn counts. Its arrival ends the watch. |

The watch ends on the first of these:

1. The quality record exists. It is read before the messages, so the transcript includes the final recap.
2. The call ended and no conversation appeared within 8 seconds: `not_answered`.
3. The call ended, a conversation exists, and no quality record arrived within 20 seconds: `completed` or `no_response`, from the transcript.
4. No conversation and no live call 45 seconds after the ring timeout: `not_answered`.
5. Ring time plus `maxMinutes` plus 2 minutes passed: `timed_out`.

Errors with status 0 (network), 408, 429, or 5xx are retried for 5 polls in a row. Other errors end the watch.

## Hanging up

`POST /calls/{call_control_id}/actions/hangup` with `{}`. 404 and 422 mean the call already ended.

## Setup

| Request | Use |
| --- | --- |
| `GET /phone_numbers?page[size]=250` | Validates the key and lists caller ID candidates with `connection_id` |
| `PATCH /phone_numbers/{id}` with `connection_id` | Routes the chosen number to the assistant's TeXML application, after a confirm |
| `GET /ai/assistants`, `GET /ai/assistants/{id}` | Lists assistants, reads `instructions`, `greeting`, and `telephony_settings.default_texml_app_id` |

## Voice and sound

Read from the [Telnyx OpenAPI spec](https://github.com/team-telnyx/openapi) on 2026-12-26.

| Request | Use |
| --- | --- |
| `POST /ai/assistants/{id}` ([reference](https://developers.telnyx.com/api-reference/assistants/update-an-assistant)) | Saves `voice_settings`, `telephony_settings`, `transcription`, and `interruption_settings`. A changed section is sent whole. Each update makes a version and Telnyx keeps 10, so changes go in one request. |
| `GET /text-to-speech/voices` | The voice list. ElevenLabs voices need an ElevenLabs key and are not listed. |
| `POST /text-to-speech/speech` with `output_type: "base64_output"` | A sample as `base64_audio`, MP3 |
| `GET /recordings?filter[call_control_id]=…`, `DELETE /recordings/{id}` | Finds a call's recording by its call id, then plays or deletes it |

- `recording_settings.enabled` defaults to `true` in Telnyx. The template sets `false`.
- `noise_suppression_config` takes `family`, `size`, and `enhancement_level` for ai-coustics, and `mode` and `attenuation_limit` for DeepFilterNet. Krisp takes nothing.
- `voice_speed` and `expressive_mode` work with `Telnyx.Ultra.*` voices only.
- `eager_eot_threshold` must not be above `eot_threshold`.

## Not used

- Call Control `POST /calls` with `assistant` overrides: it needs a Call Control application with a webhook URL.
- `gather_using_ai`: it needs `call.ai_gather.ended` webhooks to return the answers.
- Scheduled events (`/ai/assistants/{id}/scheduled_events`): built for calls at a set future time with retries. pi-telnyx places calls now.
- Missions API: built for multi-call campaigns tracked in the portal. A later version could log runs there.
