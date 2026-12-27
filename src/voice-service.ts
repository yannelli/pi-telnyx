import { withIncomingScript } from "./assistant.ts";
import { playAudio, type Exec } from "./audio.ts";
import type { CallConfig } from "./config.ts";
import type { Assistant, AssistantSettings, TelnyxClient, Voice } from "./telnyx.ts";
import { settingsBody } from "./voice-draft.ts";

/** What /telnyx voice and the recording keys in Recent calls do with Telnyx. */
export interface VoiceService {
  load(): Promise<Assistant>;
  /** Saves every change in one update, since Telnyx keeps only the last 10 versions of an assistant. */
  save(assistant: Assistant, draft: AssistantSettings): Promise<Assistant>;
  voices(): Promise<Voice[]>;
  playSample(voice: string, signal: AbortSignal): Promise<void>;
  /** False when Telnyx has no recording of the call. */
  playRecording(callId: string, signal: AbortSignal): Promise<boolean>;
  deleteRecording(callId: string): Promise<boolean>;
}

export function telnyxVoiceService(client: TelnyxClient, config: CallConfig, exec: Exec): VoiceService {
  let voices: Promise<Voice[]> | undefined;
  return {
    async load() {
      const assistant = await client.getAssistant(config.assistantId ?? "");
      if (!assistant) throw new Error("The voice agent no longer exists in Telnyx. Run setup again.");
      return assistant;
    },
    async save(assistant, draft) {
      const body: Record<string, unknown> = { ...settingsBody(assistant.settings, draft) };
      const recording = draft.telephony_settings.recording_settings as { enabled?: boolean } | undefined;
      const recorded = recording?.enabled !== false;
      if (recorded !== assistant.recordsCalls) {
        body.dynamic_variables = withIncomingScript(assistant, { agentName: config.agentName, ownerName: config.sayOwner ? config.owner.name : undefined, recorded });
      }
      return client.updateAssistant(assistant.id, body);
    },
    voices() {
      voices ??= client.listVoices().catch((error: unknown) => {
        voices = undefined;
        throw error;
      });
      return voices;
    },
    async playSample(voice, signal) {
      const words = `Hi, it's ${config.agentName}. The build passed, and I have one quick question for you.`;
      await playAudio(exec, await client.speak(voice, words, signal), "mp3", signal);
    },
    async playRecording(callId, signal) {
      const recording = await client.findRecording(callId, signal);
      if (!recording) return false;
      const response = await fetch(recording.url, { signal });
      if (!response.ok) throw new Error(`Telnyx answered ${response.status} for the recording.`);
      const extension = new URL(recording.url).pathname.endsWith(".wav") ? "wav" : "mp3";
      await playAudio(exec, new Uint8Array(await response.arrayBuffer()), extension, signal);
      return true;
    },
    async deleteRecording(callId) {
      const recording = await client.findRecording(callId);
      if (!recording) return false;
      await client.deleteRecording(recording.id);
      return true;
    },
  };
}
