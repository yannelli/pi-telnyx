import { DEFAULT_NOISE_LEVEL } from "./assistant.ts";
import type { AssistantSettings } from "./shapes.ts";
import { read, same, valueOf, type Choice, type VoiceSetting } from "./voice-draft.ts";

const ON_OFF: readonly Choice[] = [
  { value: true, label: "on" },
  { value: false, label: "off" },
];
const percent = (value: number, max: number): Choice => ({ value, label: `${Math.round((value / max) * 100)}%` });
const seconds = (...values: number[]): Choice[] => values.map((value) => ({ value, label: `${value} s` }));
const speeds = (from: number, to: number): Choice[] => {
  const steps = Math.round((to - from) * 10);
  return Array.from({ length: steps + 1 }, (_, index) => Math.round((from + index / 10) * 10) / 10).map((value) => ({
    value,
    label: value === 1 ? "normal" : `${value}×`,
  }));
};
const TENTHS = Array.from({ length: 11 }, (_, index) => index / 10);

const voiceOf = (draft: AssistantSettings) => String(draft.voice_settings.voice ?? "").toLowerCase();
const isUltra = (draft: AssistantSettings) => voiceOf(draft).startsWith("telnyx.ultra.");
const isElevenLabs = (draft: AssistantSettings) => voiceOf(draft).startsWith("elevenlabs.");
const isMiniMax = (draft: AssistantSettings) => voiceOf(draft).startsWith("minimax.");
const engineOf = (draft: AssistantSettings) => draft.telephony_settings.noise_suppression;
const isFlux = (draft: AssistantSettings) => draft.transcription.model === "deepgram/flux";
const records = (draft: AssistantSettings) => read(draft, ["telephony_settings", "recording_settings", "enabled"]) !== false;

export const VOICE_SETTINGS: readonly VoiceSetting[] = [
  {
    id: "voice",
    group: "Voice",
    label: "Voice",
    help: "Who people hear. Telnyx Ultra voices reply fastest.",
    path: ["voice_settings", "voice"],
    fallback: "",
    after: (draft) => {
      const voice = draft.voice_settings;
      if (!isUltra(draft)) {
        delete voice.expressive_mode;
        delete voice.voice_speed;
      }
      if (!isElevenLabs(draft)) for (const key of ["api_key_ref", "speed", "temperature", "similarity_boost", "style", "use_speaker_boost"]) delete voice[key];
      if (!isMiniMax(draft)) delete voice.language_boost;
    },
  },
  {
    id: "speed",
    group: "Voice",
    label: "Speed",
    help: "How fast it talks.",
    path: ["voice_settings", "voice_speed"],
    fallback: 1,
    choices: speeds(0.6, 1.5),
    applies: isUltra,
  },
  {
    id: "expressive",
    group: "Voice",
    label: "Expressive",
    help: "Lets the voice sound excited, sorry, or amused when the words call for it.",
    path: ["voice_settings", "expressive_mode"],
    fallback: false,
    choices: ON_OFF,
    applies: isUltra,
  },
  {
    id: "elevenSpeed",
    group: "Voice",
    label: "Speed",
    help: "How fast it talks.",
    path: ["voice_settings", "speed"],
    fallback: 1,
    choices: speeds(0.7, 1.2),
    applies: isElevenLabs,
  },
  {
    id: "stability",
    group: "Voice",
    label: "Stability",
    help: "Low varies the tone more. High stays even.",
    path: ["voice_settings", "temperature"],
    fallback: 0.5,
    choices: TENTHS.map((value) => percent(value, 1)),
    applies: isElevenLabs,
  },
  {
    id: "similarity",
    group: "Voice",
    label: "Similarity",
    help: "How closely it keeps to the original speaker.",
    path: ["voice_settings", "similarity_boost"],
    fallback: 0.75,
    choices: [...TENTHS, 0.75].sort((a, b) => a - b).map((value) => percent(value, 1)),
    applies: isElevenLabs,
  },
  {
    id: "style",
    group: "Voice",
    label: "Style",
    help: "Exaggerates the speaker's style. Above 0% it takes longer to reply.",
    path: ["voice_settings", "style"],
    fallback: 0,
    choices: TENTHS.map((value) => percent(value, 1)),
    applies: isElevenLabs,
  },
  {
    id: "speakerBoost",
    group: "Voice",
    label: "Speaker boost",
    help: "Sounds closer to the original speaker and takes slightly longer to reply.",
    path: ["voice_settings", "use_speaker_boost"],
    fallback: true,
    choices: ON_OFF,
    applies: isElevenLabs,
  },
  {
    id: "elevenKey",
    group: "Voice",
    label: "ElevenLabs key",
    help: "The name of the integration secret in Telnyx that holds your ElevenLabs API key.",
    path: ["voice_settings", "api_key_ref"],
    fallback: "",
    applies: isElevenLabs,
  },
  {
    id: "languageBoost",
    group: "Voice",
    label: "Language boost",
    help: "Helps MiniMax voices pronounce one language.",
    path: ["voice_settings", "language_boost"],
    fallback: null,
    choices: [
      { value: null, label: "off" },
      { value: "auto", label: "automatic" },
      ...["English", "Spanish", "French", "German", "Portuguese", "Italian", "Dutch", "Hindi", "Japanese", "Chinese"].map((value) => ({ value, label: value })),
    ],
    applies: isMiniMax,
  },
  {
    id: "noise",
    group: "Sound",
    label: "Noise cancelling",
    help: "Cleans up the other person's audio, so the voice agent hears them over traffic or a fan. Telnyx recommends ai-coustics.",
    path: ["telephony_settings", "noise_suppression"],
    fallback: "disabled",
    choices: [
      { value: "aicoustics", label: "ai-coustics" },
      { value: "krisp", label: "Krisp" },
      { value: "deepfilternet", label: "DeepFilterNet" },
      { value: "disabled", label: "off" },
    ],
    after: (draft) => {
      const engine = engineOf(draft);
      const telephony = draft.telephony_settings;
      if (engine === "aicoustics") telephony.noise_suppression_config = { family: "quail", size: "vf", enhancement_level: DEFAULT_NOISE_LEVEL };
      else if (engine === "deepfilternet") telephony.noise_suppression_config = { mode: "advanced", attenuation_limit: 100 };
      else delete telephony.noise_suppression_config;
    },
  },
  {
    id: "noiseLevel",
    group: "Sound",
    label: "Strength",
    help: "Higher removes more noise. Too high can clip quiet speech.",
    path: ["telephony_settings", "noise_suppression_config", "enhancement_level"],
    fallback: 0.8,
    choices: TENTHS.map((value) => percent(value, 1)),
    applies: (draft) => engineOf(draft) === "aicoustics",
  },
  {
    id: "noiseLimit",
    group: "Sound",
    label: "Strength",
    help: "Higher removes more noise. Too high can clip quiet speech.",
    path: ["telephony_settings", "noise_suppression_config", "attenuation_limit"],
    fallback: 100,
    choices: TENTHS.map((value) => percent(Math.round(value * 100), 100)),
    applies: (draft) => engineOf(draft) === "deepfilternet",
  },
  {
    id: "background",
    group: "Sound",
    label: "Background sound",
    help: "Plays quiet office noise behind the voice.",
    path: ["voice_settings", "background_audio"],
    fallback: { type: "predefined_media", value: "silence" },
    choices: [
      { value: { type: "predefined_media", value: "silence" }, label: "none" },
      { value: { type: "predefined_media", value: "office", volume: 0.3 }, label: "quiet office" },
      { value: { type: "predefined_media", value: "office", volume: 0.7 }, label: "busy office" },
    ],
  },
  {
    id: "recording",
    group: "Recording",
    label: "Record calls",
    help: "Telnyx keeps the audio. Everyone but you is told at the start of the call. Some places require their consent.",
    path: ["telephony_settings", "recording_settings", "enabled"],
    fallback: true,
    choices: ON_OFF,
  },
  {
    id: "redaction",
    group: "Recording",
    label: "Silence in recordings",
    help: "Cuts these details out of the audio. Works on English only.",
    path: ["telephony_settings", "recording_settings", "redaction"],
    fallback: [],
    choices: [
      { value: [], label: "nothing" },
      { value: ["pci"], label: "card numbers" },
      { value: ["pci", "pii"], label: "cards, names, and addresses" },
      { value: ["pci", "pii", "phi"], label: "cards, names, addresses, and health" },
    ],
    applies: records,
  },
  {
    id: "channels",
    group: "Recording",
    label: "Tracks",
    help: "Separate keeps each speaker on their own side of the stereo file.",
    path: ["telephony_settings", "recording_settings", "channels"],
    fallback: "dual",
    choices: [
      { value: "dual", label: "separate" },
      { value: "single", label: "mixed" },
    ],
    applies: records,
  },
  {
    id: "format",
    group: "Recording",
    label: "File type",
    help: "MP3 files are smaller. WAV files are not compressed.",
    path: ["telephony_settings", "recording_settings", "format"],
    fallback: "mp3",
    choices: [
      { value: "mp3", label: "MP3" },
      { value: "wav", label: "WAV" },
    ],
    applies: records,
  },
  {
    id: "interrupt",
    group: "Conversation",
    label: "Can be interrupted",
    help: "It stops talking when the other person starts.",
    path: ["interruption_settings", "enable"],
    fallback: true,
    choices: ON_OFF,
  },
  {
    id: "greeting",
    group: "Conversation",
    label: "Finish the greeting",
    help: "Says the whole greeting even if the person talks over it.",
    path: ["interruption_settings", "disable_greeting_interruption"],
    fallback: false,
    choices: ON_OFF,
    applies: (draft) => read(draft, ["interruption_settings", "enable"]) !== false,
  },
  {
    id: "patience",
    group: "Conversation",
    label: "Waits before replying",
    help: "Patient cuts people off less. Quick replies sooner.",
    path: ["transcription", "settings", "eot_threshold"],
    fallback: 0.8,
    choices: [
      { value: 0.6, label: "quick" },
      { value: 0.8, label: "balanced" },
      { value: 0.9, label: "patient" },
    ],
    applies: isFlux,
    // Telnyx rejects an eager threshold above the main one, and its default is 0.8.
    after: (draft) => {
      const settings = draft.transcription.settings as Record<string, unknown>;
      settings.eager_eot_threshold = Math.min(Number(settings.eager_eot_threshold ?? 0.8), Number(settings.eot_threshold));
    },
  },
  {
    id: "checkIn",
    group: "Conversation",
    label: "Checks in after",
    help: "How long it waits in silence before asking if the person is still there.",
    path: ["telephony_settings", "user_idle_reply_secs"],
    fallback: 10,
    choices: seconds(5, 10, 15, 20, 30),
  },
  {
    id: "hangUp",
    group: "Conversation",
    label: "Hangs up after",
    help: "How long the silence can last before it ends the call.",
    path: ["telephony_settings", "user_idle_timeout_secs"],
    fallback: 40,
    choices: seconds(20, 30, 40, 60, 90, 120),
  },
  {
    id: "transcriber",
    group: "Conversation",
    label: "Speech to text",
    help: "The model that writes down what the person says. Flux is best at knowing when they have finished.",
    path: ["transcription", "model"],
    fallback: "deepgram/flux",
    choices: [
      { value: "deepgram/flux", label: "Deepgram Flux" },
      { value: "deepgram/nova-3", label: "Deepgram Nova 3" },
      { value: "assemblyai/stt-3-7-realtime-agent", label: "AssemblyAI 3.7" },
      { value: "soniox/stt-rt-v6", label: "Soniox v6" },
      { value: "nvidia/parakeet-v3", label: "Parakeet v3" },
    ],
    after: (draft) => {
      const settings = draft.transcription.settings as Record<string, unknown> | undefined;
      if (settings && !isFlux(draft)) for (const key of ["eot_threshold", "eot_timeout_ms", "eager_eot_threshold"]) delete settings[key];
    },
  },
  {
    id: "language",
    group: "Conversation",
    label: "Listens for",
    help: "The language the other person speaks.",
    path: ["transcription", "language"],
    fallback: "auto",
    choices: [
      ["en", "English"],
      ["es", "Spanish"],
      ["fr", "French"],
      ["de", "German"],
      ["pt", "Portuguese"],
      ["it", "Italian"],
      ["nl", "Dutch"],
      ["hi", "Hindi"],
      ["ja", "Japanese"],
      ["ru", "Russian"],
      ["auto", "any language"],
    ].map(([value, label]) => ({ value, label: label as string })),
  },
  {
    id: "keyterms",
    group: "Conversation",
    label: "Words to expect",
    help: "Names and jargon it should recognize, separated by commas.",
    path: ["transcription", "settings", "keyterm"],
    fallback: "",
    applies: (draft) => /^(deepgram|assemblyai)\//.test(String(draft.transcription.model ?? "")),
  },
];

/** The settings whose value differs, among those that apply to the draft. */
export function changed(before: AssistantSettings, draft: AssistantSettings): VoiceSetting[] {
  return VOICE_SETTINGS.filter((setting) => (setting.applies?.(draft) ?? true) && !same(valueOf(before, setting), valueOf(draft, setting)));
}

export function describeValue(draft: AssistantSettings, setting: VoiceSetting): string {
  const value = valueOf(draft, setting);
  if (setting.id === "voice") return value ? voiceName(String(value)) : "Telnyx default";
  const choice = setting.choices?.find((item) => same(item.value, value));
  if (choice) return choice.label;
  if (value === "" || value === undefined || value === null) return "none";
  return typeof value === "object" ? "custom" : String(value);
}

/** "Telnyx.Ultra.Clara" as "Clara · Telnyx Ultra". A voice whose id ends in a UUID is "Telnyx Ultra voice". */
export function voiceName(id: string): string {
  const model = voiceModel(id);
  const name = id.slice(id.lastIndexOf(".") + 1);
  if (!model) return name;
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name) ? `${model} voice` : `${name} · ${model}`;
}

/** "Telnyx.Ultra.Clara" as "Telnyx Ultra". The model part may hold dots of its own, as in speech-2.8-turbo. */
export function voiceModel(id: string): string {
  const [, provider, model] = /^([^.]+)\.(?:(.+)\.)?[^.]*$/.exec(id) ?? [];
  return [provider, model].filter(Boolean).join(" ");
}

/** One line for the first screen and /telnyx status. */
export function summarize(settings: AssistantSettings): string {
  const voice = String(settings.voice_settings.voice ?? "");
  const noise = engineOf(settings);
  return [
    voice ? voiceName(voice).split(" · ")[0] : "default voice",
    noise && noise !== "disabled" ? "noise cancelling" : undefined,
    records(settings) ? "records calls" : "not recorded",
  ]
    .filter(Boolean)
    .join(" · ");
}
