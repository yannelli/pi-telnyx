import type { Voice } from "./telnyx.ts";
import { voiceModel } from "./voice-settings.ts";

export type Facet = "language" | "gender" | "age" | "provider";
export const FACETS: readonly Facet[] = ["language", "gender", "age", "provider"];
export type VoiceFilter = Partial<Record<Facet, string>>;

export interface FacetChoice {
  value: string;
  count: number;
}

const UNKNOWN = "not stated";

const LANGUAGES: Record<string, string> = {
  af: "Afrikaans", am: "Amharic", ar: "Arabic", az: "Azerbaijani", be: "Belarusian", bg: "Bulgarian", bn: "Bengali", bs: "Bosnian",
  ca: "Catalan", cs: "Czech", cy: "Welsh", da: "Danish", de: "German", el: "Greek", en: "English", es: "Spanish", et: "Estonian",
  eu: "Basque", fa: "Persian", fi: "Finnish", fil: "Filipino", fr: "French", ga: "Irish", gl: "Galician", gu: "Gujarati", he: "Hebrew",
  hi: "Hindi", hr: "Croatian", hu: "Hungarian", hy: "Armenian", id: "Indonesian", is: "Icelandic", it: "Italian", ja: "Japanese",
  jv: "Javanese", ka: "Georgian", kk: "Kazakh", km: "Khmer", kn: "Kannada", ko: "Korean", lo: "Lao", lt: "Lithuanian", lv: "Latvian",
  mk: "Macedonian", ml: "Malayalam", mn: "Mongolian", mr: "Marathi", ms: "Malay", mt: "Maltese", my: "Burmese", nb: "Norwegian",
  ne: "Nepali", nl: "Dutch", no: "Norwegian", or: "Odia", pa: "Punjabi", pl: "Polish", ps: "Pashto", pt: "Portuguese", ro: "Romanian",
  ru: "Russian", si: "Sinhala", sk: "Slovak", sl: "Slovenian", so: "Somali", sq: "Albanian", sr: "Serbian", su: "Sundanese",
  sv: "Swedish", sw: "Swahili", ta: "Tamil", te: "Telugu", th: "Thai", tl: "Filipino", tr: "Turkish", uk: "Ukrainian", ur: "Urdu",
  uz: "Uzbek", vi: "Vietnamese", yue: "Cantonese", zh: "Chinese", zu: "Zulu",
};

const PROVIDERS: Record<string, string> = {
  aws: "AWS Polly", azure: "Azure", elevenlabs: "ElevenLabs", humain: "Humain", inworld: "Inworld", minimax: "MiniMax",
  resemble: "Resemble", rime: "Rime", soniox: "Soniox", telnyx: "Telnyx", xai: "xAI",
};

/** Words in a voice's name that say how old it sounds. */
const AGES: ReadonlyArray<readonly [string, RegExp]> = [
  ["child", /^(child|children|kid|kids|baby|toddler)$/],
  ["young", /^(young|youth|youthful|teen|teenage|teenager|boy|girl)$/],
  ["middle-aged", /^(middle|midlife)$/],
  ["older", /^(old|older|elder|elderly|senior|mature|aged|grandma|grandpa|grandmother|grandfather)$/],
];

/** What a voice counts as under a filter. */
export function facetOf(voice: Voice, facet: Facet): string {
  if (facet === "language") return languageName(voice.language);
  if (facet === "gender") return voice.gender?.toLowerCase() || UNKNOWN;
  if (facet === "age") return ageOf(voice);
  const provider = voice.provider.toLowerCase();
  // Telnyx's own models differ in speed and price, so each one is a choice of its own.
  return provider === "telnyx" ? voiceModel(voice.id) || "Telnyx" : (PROVIDERS[provider] ?? voice.provider);
}

export function matchesFilter(voice: Voice, filter: VoiceFilter): boolean {
  return FACETS.every((facet) => filter[facet] === undefined || facetOf(voice, facet) === filter[facet]);
}

/** The values a facet can take with the other filters on, most voices first and "not stated" last. */
export function facetChoices(voices: readonly Voice[], filter: VoiceFilter, facet: Facet): FacetChoice[] {
  const others = { ...filter, [facet]: undefined };
  const counts = new Map<string, number>();
  for (const voice of voices) {
    if (!matchesFilter(voice, others)) continue;
    const value = facetOf(voice, facet);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => Number(a.value === UNKNOWN) - Number(b.value === UNKNOWN) || b.count - a.count || a.value.localeCompare(b.value));
}

export function describeFilter(filter: VoiceFilter): string {
  return FACETS.map((facet) => filter[facet] && (filter[facet] === UNKNOWN ? `${facet} ${UNKNOWN}` : filter[facet])).filter(Boolean).join(" · ");
}

function languageName(code: string | undefined): string {
  const base = code?.split(/[-_]/)[0]?.toLowerCase();
  if (!base) return UNKNOWN;
  return LANGUAGES[base] ?? (base.length <= 3 ? base.toUpperCase() : base.charAt(0).toUpperCase() + base.slice(1));
}

/** Telnyx's list has no age, but some providers put it in the name, such as English_ReservedYoungMan. */
function ageOf(voice: Voice): string {
  if (voice.age) return voice.age.toLowerCase();
  const words = `${voice.name} ${voice.id}`.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/);
  return AGES.find(([, pattern]) => words.some((word) => pattern.test(word)))?.[0] ?? UNKNOWN;
}
