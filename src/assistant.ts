import { GREETING_VARIABLE, INSTRUCTIONS_VARIABLE } from "./brief.ts";
import type { Assistant } from "./telnyx.ts";

export const ASSISTANT_NAME = "pi-telnyx voice agent";
export const VOICE_MODEL = "zai-org/GLM-5.3-Flash";
export const TRANSCRIPTION_MODEL = "deepgram/flux";

const INSTRUCTIONS_TEMPLATE = `{{${INSTRUCTIONS_VARIABLE}}}`;
const GREETING_TEMPLATE = `{{${GREETING_VARIABLE}}}`;

const VOICEMAIL_PROMPT =
  "You reached voicemail. Leave a message of at most 20 seconds: say who you are and who you are calling for, give the TLDR in one sentence, and say they will hear back soon. Do not ask questions.";

const HANGUP_DESCRIPTION =
  "Hang up the call. Use it right after your goodbye, when the person asks to end the call, or when nobody responds.";

export interface TemplateOptions {
  agentName: string;
  ownerName?: string;
  /** Inbound callers hear that the call is recorded. */
  recorded?: boolean;
}

/**
 * The body for POST /ai/assistants. Every call replaces the instructions and greeting with dynamic variables.
 * Telnyx picks its default voice when none is given.
 */
export function assistantTemplate(options: TemplateOptions, voice?: string): Record<string, unknown> {
  return {
    name: ASSISTANT_NAME,
    description: "Places calls for the pi coding agent. Each call sets the instructions and greeting.",
    model: VOICE_MODEL,
    instructions: INSTRUCTIONS_TEMPLATE,
    greeting: GREETING_TEMPLATE,
    dynamic_variables: {
      [INSTRUCTIONS_VARIABLE]: fallbackInstructions(options),
      [GREETING_VARIABLE]: fallbackGreeting(options),
    },
    enabled_features: ["telephony"],
    ...(voice ? { voice_settings: { voice } } : {}),
    transcription: { model: TRANSCRIPTION_MODEL, language: "en" },
    tools: [{ type: "hangup", hangup: { description: HANGUP_DESCRIPTION } }],
    telephony_settings: {
      // Telnyx records assistant calls unless told not to.
      recording_settings: { enabled: false },
      noise_suppression: "aicoustics",
      noise_suppression_config: { family: "quail", size: "vf", enhancement_level: 0.8 },
      user_idle_timeout_secs: 40,
      voicemail_detection: {
        on_voicemail_detected: {
          action: "leave_message_and_stop_assistant",
          voicemail_message: { type: "prompt", prompt: VOICEMAIL_PROMPT },
        },
      },
    },
    tags: ["pi-telnyx"],
  };
}

/**
 * The fields that turn an existing assistant into one that pi-telnyx can brief. Its tools stay as they are.
 * The fallbacks join its existing dynamic variables, so inbound callers never hear a raw {{call_greeting}}.
 */
export function templateFields(assistant: Assistant, options: TemplateOptions): Record<string, unknown> {
  return {
    instructions: INSTRUCTIONS_TEMPLATE,
    greeting: GREETING_TEMPLATE,
    dynamic_variables: {
      ...assistant.dynamicVariables,
      [INSTRUCTIONS_VARIABLE]: fallbackInstructions(options),
      [GREETING_VARIABLE]: fallbackGreeting(options),
    },
  };
}

/** The assistant's variables with a greeting that says whether inbound calls are recorded. */
export function withRecordingNotice(assistant: Assistant, options: TemplateOptions): Record<string, unknown> {
  return { ...assistant.dynamicVariables, [GREETING_VARIABLE]: fallbackGreeting(options) };
}

export function isBriefable(assistant: Assistant): boolean {
  return assistant.instructions.includes(INSTRUCTIONS_TEMPLATE);
}

export function hasBriefableGreeting(assistant: Assistant): boolean {
  return (assistant.greeting ?? "").includes(GREETING_TEMPLATE);
}

/** Used when someone calls the assistant's number, since no brief exists for inbound calls. */
function fallbackInstructions(options: TemplateOptions): string {
  const owner = options.ownerName ?? "its owner";
  return [
    `You are ${options.agentName}, an AI voice assistant that places outbound calls for ${owner}.`,
    "This line does not take requests. Tell the caller that, briefly and politely.",
    `If they want to reach ${owner}, say you will let ${owner} know they called. Then say goodbye and use the hangup tool.`,
  ].join(" ");
}

function fallbackGreeting(options: TemplateOptions): string {
  const owner = options.ownerName ? ` for ${options.ownerName}` : "";
  const recorded = options.recorded ? " This call is recorded." : "";
  return `Hi, this is ${options.agentName}, an AI assistant${owner}.${recorded} This line only makes outbound calls.`;
}
