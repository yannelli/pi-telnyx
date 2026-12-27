import { assistantTemplate, type TemplateOptions } from "./assistant.ts";
import { TelnyxError, type Assistant, type TelnyxClient, type Voice } from "./telnyx.ts";

const PREFERRED_VOICE = "Clara";
const MAX_ATTEMPTS = 3;

/** English Telnyx Ultra voices first, then other Telnyx voices, then English from anyone else. */
export function voiceRank(voice: Voice): number {
  const english = /^en\b/i.test(voice.language ?? "");
  const telnyx = voice.provider.toLowerCase() === "telnyx";
  const ultra = voice.id.toLowerCase().startsWith("telnyx.ultra.");
  return (english ? 0 : 4) + (ultra ? 0 : telnyx ? 1 : 2);
}

/** The account's English Telnyx voices, best first. */
export function setupVoices(voices: readonly Voice[]): Voice[] {
  const preferred = (voice: Voice): number => (voice.name === PREFERRED_VOICE ? 0 : 1);
  return voices
    .filter((voice) => voiceRank(voice) <= 1)
    .sort((a, b) => voiceRank(a) - voiceRank(b) || preferred(a) - preferred(b));
}

/**
 * Creates the voice agent with a voice this account has. Telnyx documents voices that it then rejects, so a rejected
 * voice moves on to the next one, and last to the Telnyx default. A rejected request creates nothing.
 */
export async function createVoiceAgent(client: TelnyxClient, options: TemplateOptions): Promise<Assistant> {
  for (const voice of setupVoices(await listVoices(client)).slice(0, MAX_ATTEMPTS)) {
    try {
      return await client.createAssistant(assistantTemplate(options, voice.id));
    } catch (error) {
      if (!isVoiceRejection(error)) throw error;
    }
  }
  return client.createAssistant(assistantTemplate(options));
}

/** A key that cannot list voices can still create an agent with the Telnyx default. */
async function listVoices(client: TelnyxClient): Promise<Voice[]> {
  try {
    return await client.listVoices();
  } catch (error) {
    if (error instanceof TelnyxError && error.status >= 400 && error.status < 500 && error.status !== 401) return [];
    throw error;
  }
}

function isVoiceRejection(error: unknown): boolean {
  return error instanceof TelnyxError && (error.status === 400 || error.status === 422) && /\bvoice\b/i.test(error.message);
}
