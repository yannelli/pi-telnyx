import { isUs48 } from "./phone.ts";
import { providerName, type ModelChoice, type TokenPrices } from "./models.ts";
import type { PriceList } from "./prices.ts";
import type { AssistantSettings } from "./shapes.ts";

/** What Telnyx assumes for a voice agent on its pricing page: 6,000 prompt tokens a minute, 60% cached, and 500 tokens out. */
const PROMPT_TOKENS = 6_000;
const CACHED_SHARE = 0.6;
const COMPLETION_TOKENS = 500;
/** About half of a minute of speech. */
const SPOKEN_CHARACTERS = 500;

export interface CostLine {
  label: string;
  /** US dollars. Missing when somebody else bills it or the price is unknown. */
  amount?: number;
  per: "minute" | "call";
  note?: string;
}

export interface CostEstimate {
  perMinute: number;
  perCall: number;
  lines: CostLine[];
}

export interface CostInput {
  settings: AssistantSettings;
  model: ModelChoice | undefined;
  tokenPrices: TokenPrices | undefined;
  prices: PriceList;
  detectsVoicemail: boolean;
  /** The number to call, for the phone network's price. */
  to: string | undefined;
}

export function estimateCost(input: CostInput): CostEstimate {
  const { settings, prices } = input;
  const telephony = settings.telephony_settings;
  const lines: CostLine[] = [
    { label: "Voice engine", amount: prices.engine, per: "minute", note: "speech to text and Telnyx voices" },
    { label: "Model", amount: tokenCost(input.tokenPrices), per: "minute", note: modelNote(input) },
    { label: "Voice API", amount: prices.callFee, per: "minute" },
    input.to && isUs48(input.to)
      ? { label: "Phone network", amount: prices.usNetwork, per: "minute", note: "to most US numbers" }
      : { label: "Phone network", per: "minute", note: "depends on the country" },
  ];
  const voice = String(settings.voice_settings.voice ?? "");
  if (voice && !/^telnyx\./i.test(voice)) {
    const rate = prices.voices.find((family) => family.id.test(voice))?.rate;
    lines.push({ label: "Voice", amount: rate === undefined ? undefined : rate * SPOKEN_CHARACTERS, per: "minute", note: rate === undefined ? "Telnyx lists no price for it" : "not a Telnyx voice" });
  }
  const noise = String(telephony.noise_suppression ?? "disabled");
  if (noise !== "disabled") lines.push({ label: "Noise cancelling", amount: prices.noise[noise], per: "minute" });
  if ((telephony.recording_settings as { enabled?: boolean } | undefined)?.enabled !== false) lines.push({ label: "Recording", amount: prices.recording, per: "minute" });
  if (input.detectsVoicemail) lines.push({ label: "Voicemail check", amount: prices.voicemailCheck, per: "call" });

  const total = (per: CostLine["per"]) => lines.reduce((sum, line) => sum + (line.per === per ? (line.amount ?? 0) : 0), 0);
  return { perMinute: total("minute"), perCall: total("call"), lines };
}

/** Telnyx bills whole minutes. */
export function callCost(estimate: CostEstimate, minutes: number): number {
  return estimate.perCall + estimate.perMinute * Math.max(1, Math.ceil(minutes));
}

/** "About $0.07 a minute · $0.36 for 5 minutes", plus what the total leaves out. */
export function describeCost(estimate: CostEstimate, minutes: number): string {
  const missing = estimate.lines.filter((line) => line.amount === undefined).map((line) => line.label.toLowerCase());
  const length = Math.max(1, Math.ceil(minutes));
  const call = `${money(callCost(estimate, length))} for ${length === 1 ? "a minute" : `${length} minutes`}`;
  return `About ${money(estimate.perMinute)} a minute · ${call}${missing.length > 0 ? `, plus the ${missing.join(" and ")}` : ""}`;
}

/** Two decimals, or two significant digits under a cent. */
export function money(value: number): string {
  if (value === 0) return "$0";
  return value >= 0.01 ? `$${value.toFixed(2)}` : `$${Number(value.toPrecision(2))}`;
}

function tokenCost(prices: TokenPrices | undefined): number | undefined {
  if (!prices) return undefined;
  const prompt = PROMPT_TOKENS * ((1 - CACHED_SHARE) * prices.prompt + CACHED_SHARE * prices.cached);
  return (prompt + COMPLETION_TOKENS * prices.completion) / 1_000_000;
}

function modelNote(input: CostInput): string | undefined {
  if (!input.model) return undefined;
  const owner = input.model.baseUrl ? providerName(input.model.baseUrl) : undefined;
  if (input.tokenPrices) return owner ? `billed by ${owner}` : "at Telnyx's typical token use";
  return owner ? `${owner} bills it and does not list prices` : "Telnyx lists no price for it";
}
