import type { TelnyxHttp } from "./http.ts";
import { record, text } from "./shapes.ts";

/** Telnyx's public prices in US dollars. A price Telnyx does not list is left out. */
export interface PriceList {
  /** Speech to text, turn taking, and Telnyx-hosted voices, per minute. */
  engine?: number;
  /** The voice API fee, per minute. */
  callFee?: number;
  /** The phone network for a US number, per minute. */
  usNetwork?: number;
  recording?: number;
  noise: Partial<Record<string, number>>;
  /** Answering machine detection, per call. */
  voicemailCheck?: number;
  /** Voices outside Telnyx, per character, by what their voice ids look like. */
  voices: Array<{ id: RegExp; rate: number }>;
}

interface Price {
  name: string;
  rate: number;
}

/** Prices differ within a provider, so a voice without a clear match stays unpriced. */
const VOICE_FAMILIES: ReadonlyArray<{ id: RegExp; price: RegExp }> = [
  { id: /^aws\..*generative/i, price: /Features Generative Text-To-Speech/i },
  { id: /^aws\..*neural/i, price: /Features Neural Text-To-Speech/i },
  { id: /^azure\..*HD/i, price: /Azure Neural HD Text-To-Speech/i },
  { id: /^azure\.(?!.*(HD|MAI)).*neural$/i, price: /Azure Neural Standard Text-To-Speech/i },
  { id: /^humain\./i, price: /Humain Text-To-Speech/i },
  { id: /^inworld\..*max/i, price: /Inworldmax Text-To-Speech/i },
  { id: /^inworld\..*mini/i, price: /Inworldmini Text-To-Speech/i },
  { id: /^minimax\./i, price: /Minimax Text-To-Speech/i },
  { id: /^resemble\./i, price: /Resemble Text-To-Speech/i },
  { id: /^rime\./i, price: /Rime Text-To-Speech/i },
  { id: /^soniox\./i, price: /Soniox Text-To-Speech/i },
];

/** GET /pricing/products/{slug}. The catalog is public, and prices change without a release of pi-telnyx. */
export async function loadPrices(http: TelnyxHttp): Promise<PriceList> {
  const [voiceAi, voiceApi, network] = await Promise.all([
    readProduct(http, "voice-ai"),
    readProduct(http, "voice-api"),
    readProduct(http, "elastic-sip-outbound", { "filter[country_iso]": "US" }),
  ]);
  const find = (prices: Price[], name: RegExp) => prices.find((price) => name.test(price.name))?.rate;
  return {
    engine: find(voiceAi, /Features Voice AI Assistant - per minute/i),
    callFee: find(voiceApi, /Call Control Termination AI Usage/i),
    usNetwork: find(network, /United States 48/i),
    recording: find(voiceApi, /recording audio during an termination call/i),
    noise: {
      aicoustics: find(voiceApi, /AiCoustics Noise Suppression/i),
      krisp: find(voiceApi, /Krisp Noise Suppression/i),
      deepfilternet: find(voiceApi, /Standard Noise Suppression/i),
    },
    voicemailCheck: find(voiceApi, /Premium AMD/i),
    voices: VOICE_FAMILIES.flatMap(({ id, price }) => {
      const matches = voiceApi.filter((item) => price.test(item.name));
      const rate = (matches.find((item) => /\bAI\b/.test(item.name)) ?? matches[0])?.rate;
      return rate === undefined ? [] : [{ id, rate }];
    }),
  };
}

async function readProduct(http: TelnyxHttp, slug: string, filter: Record<string, string> = {}): Promise<Price[]> {
  const prices: Price[] = [];
  for (const value of await http.requestAll(`/pricing/products/${slug}`, filter)) {
    const item = record(value);
    const name = text(item.name) ?? text(item.description);
    const rate = Number(item.rate ?? NaN);
    if (name && Number.isFinite(rate)) prices.push({ name, rate });
  }
  return prices;
}
