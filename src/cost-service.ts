import { providerModels } from "./model-service.ts";
import { PROVIDERS, toModels, type Model, type ModelChoice, type TokenPrices } from "./models.ts";
import { loadPrices, type PriceList } from "./prices.ts";
import { loadCallSpeeds, testSpeed, type CallSpeed, type SpeedTest } from "./reply-time.ts";
import { list } from "./shapes.ts";
import type { TelnyxClient } from "./telnyx.ts";

const OPENROUTER = PROVIDERS.find((provider) => provider.id === "openrouter")?.baseUrl;

export interface CostData {
  prices: PriceList;
  speeds: CallSpeed[];
  tokenPrices(choice: ModelChoice | undefined): TokenPrices | undefined;
}

export interface CostService {
  load(): Promise<CostData>;
  /** The next load reads everything again. The price lists depend on the saved model. */
  forget(): void;
  test(model: string, voice: string): Promise<SpeedTest>;
}

export function telnyxCostService(client: TelnyxClient, assistantId: string): CostService {
  let data: Promise<CostData> | undefined;
  return {
    load() {
      data ??= load(client, assistantId);
      data.catch(() => (data = undefined));
      return data;
    },
    forget() {
      data = undefined;
    },
    test: (model, voice) => testSpeed(client, model, voice),
  };
}

async function load(client: TelnyxClient, assistantId: string): Promise<CostData> {
  const assistant = client.getAssistant(assistantId);
  const [prices, speeds, models, openRouter] = await Promise.all([
    loadPrices(client),
    loadCallSpeeds(client, assistantId),
    client.request("GET", "/ai/openai/models", {}).then((body) => toModels(list(body))),
    // OpenRouter's price list is public, and only its own users need it.
    assistant.then((found) => (OPENROUTER && found?.models.external_llm?.base_url === OPENROUTER ? providerModels(OPENROUTER) : [])),
  ]);
  const pricesIn = (from: Model[], id: string) => from.find((model) => model.id === id)?.prices;
  return {
    prices,
    speeds,
    tokenPrices(choice) {
      if (!choice) return undefined;
      return choice.prices ?? (choice.baseUrl === undefined ? pricesIn(models, choice.id) : choice.baseUrl === OPENROUTER ? pricesIn(openRouter, choice.id) : undefined);
    },
  };
}
