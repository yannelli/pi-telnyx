import type { TelnyxHttp } from "./http.ts";
import { list, record, text } from "./shapes.ts";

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
  /** Voices outside Telnyx, per character, by the provider's name in the voice id. */
  voices: Partial<Record<string, number>>;
}

interface Price {
  name: string;
  rate: number;
}

const VOICE_NAMES: Record<string, RegExp> = {
  aws: /(^|Features )Neural Text-To-Speech/i,
  azure: /Azure Neural HD Text-To-Speech/i,
  humain: /Humain Text-To-Speech/i,
  inworld: /Inworldmax Text-To-Speech/i,
  minimax: /Minimax Text-To-Speech/i,
  resemble: /Resemble Text-To-Speech/i,
  rime: /Rime Text-To-Speech/i,
  soniox: /Soniox Text-To-Speech/i,
};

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
    voices: Object.fromEntries(
      Object.entries(VOICE_NAMES).map(([provider, name]) => {
        const matches = voiceApi.filter((price) => name.test(price.name));
        return [provider, (matches.find((price) => /\bAI\b/.test(price.name)) ?? matches[0])?.rate];
      }),
    ),
  };
}

async function readProduct(http: TelnyxHttp, slug: string, filter: Record<string, string> = {}): Promise<Price[]> {
  const prices: Price[] = [];
  for (let page = 1; ; page++) {
    const body = await http.request("GET", `/pricing/products/${slug}`, { query: { "page[size]": 100, "page[number]": page, ...filter } });
    for (const value of list(body)) {
      const item = record(value);
      const name = text(item.name) ?? text(item.description);
      const rate = Number(item.rate ?? NaN);
      if (name && Number.isFinite(rate)) prices.push({ name, rate });
    }
    if (page >= Number(record(record(body).meta).total_pages ?? 1)) return prices;
  }
}
