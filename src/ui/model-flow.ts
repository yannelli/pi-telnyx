import type { ModelService } from "../model-service.ts";
import { PROVIDERS, providerName, publicUrlError, type Model, type ModelChoice, type Provider, type TokenPrices } from "../models.ts";
import type { Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";
import { PickScreen } from "./pick.ts";
import { TextForm } from "./text-form.ts";

export interface ModelFlow {
  context: ScreenContext;
  service: ModelService;
  current: ModelChoice | undefined;
  /** Takes the choice and says which screen to go back to. */
  done(choice: ModelChoice): ScreenResult;
}

const PASTE = "paste-a-new-key";
const NO_KEY = "no-key";

/** Telnyx's models, with a way into another provider at the top. */
export function modelPicker(flow: ModelFlow, title: string): Screen {
  const models = new Map<string, Model>();
  return new PickScreen(flow.context, {
    title,
    placeholder: "a model or company",
    loading: "Getting the models from Telnyx…",
    selected: flow.current?.baseUrl ? undefined : flow.current?.id,
    help: "Telnyx recommends the marked models for calls. It does not check the others on live calls.",
    async load() {
      for (const model of await flow.service.models()) models.set(model.id, model);
      return [
        ...PROVIDERS.map((provider, index): Row => ({ id: `provider:${provider.id}`, label: provider.name, detail: provider.baseUrl || "any OpenAI-compatible URL", ...(index === 0 ? { heading: "With your own key" } : {}) })),
        ...[...models.values()].map((model, index): Row => ({ ...modelRow(model), ...(index === 0 ? { heading: "On Telnyx" } : {}) })),
      ];
    },
    pick(id) {
      const provider = PROVIDERS.find((item) => id === `provider:${item.id}`);
      if (provider) return { kind: "push", screen: urlForm(flow, provider) };
      const model = models.get(id);
      const choice: ModelChoice = { id, prices: model?.prices };
      if (!model || model.owner.toLowerCase() === "telnyx") return flow.done(choice);
      return { kind: "push", screen: keyPicker(flow, model.owner, (key) => flow.done({ ...choice, ...key })) };
    },
  });
}

function urlForm(flow: ModelFlow, provider: Provider): Screen {
  const current = flow.current?.baseUrl;
  const value = provider.baseUrl || (current && !PROVIDERS.some((item) => item.baseUrl === current) ? current : "");
  const options = {
    label: "Base URL",
    value,
    placeholder: "https://api.example.com/v1",
    validate: publicUrlError,
    help: "Telnyx calls this address during the call. It must speak the OpenAI chat completions API.",
  };
  return new TextForm(flow.context, provider.name, options, (text) => {
    const baseUrl = text.replace(/\/+$/, "");
    return { kind: "push", screen: keyPicker(flow, providerName(baseUrl), (key) => ({ kind: "push", screen: providerPicker(flow, baseUrl, key) })) };
  });
}

/** The provider keys stored in Telnyx, or a new one. */
function keyPicker(flow: ModelFlow, owner: string, next: (key: Pick<ModelChoice, "keyRef" | "newKey">) => ScreenResult): Screen {
  return new PickScreen(flow.context, {
    title: `${owner} key`,
    placeholder: "a key's name",
    loading: "Getting your stored keys from Telnyx…",
    selected: flow.current?.keyRef ? `key:${flow.current.keyRef}` : undefined,
    help: "Telnyx keeps provider keys as integration secrets and never shows them again.",
    load: async () => [
      { id: PASTE, label: "Paste a new key", detail: "stored in Telnyx when you save" },
      { id: NO_KEY, label: "No key" },
      ...(await flow.service.keys()).map((name, index): Row => ({ id: `key:${name}`, label: name, ...(index === 0 ? { heading: "Stored in Telnyx" } : {}) })),
    ],
    pick(id) {
      if (id === NO_KEY) return next({});
      if (id !== PASTE) return next({ keyRef: id.slice("key:".length) });
      const options = {
        label: "API key",
        secret: true,
        validate: (value: string) => (value.length < 8 || /\s/.test(value) ? "Paste the whole key." : undefined),
        help: "pi sends it to Telnyx when you save and does not keep a copy.",
      };
      return { kind: "push", screen: new TextForm(flow.context, `${owner} key`, options, (newKey) => next({ newKey })) };
    },
  });
}

function providerPicker(flow: ModelFlow, baseUrl: string, key: Pick<ModelChoice, "keyRef" | "newKey">): Screen {
  const prices = new Map<string, TokenPrices | undefined>();
  const owner = providerName(baseUrl);
  return new PickScreen(flow.context, {
    title: `${owner} model`,
    placeholder: "a model, or type its id",
    loading: `Getting the models from ${owner}…`,
    selected: flow.current?.baseUrl === baseUrl ? flow.current.id : undefined,
    async load() {
      const models = await flow.service.providerModels(baseUrl, key.newKey);
      for (const model of models) prices.set(model.id, model.prices);
      return models.map(modelRow);
    },
    typed: (text) => ({ id: text, label: `Use "${text}"`, detail: "as typed" }),
    failedHelp: (error) => (key.keyRef ? "Telnyx holds this key, so pi cannot list the models. Type the model's id." : `${error.message} You can still type the model's id.`),
    pick: (id) => flow.done({ id, baseUrl, prices: prices.get(id), ...key }),
  });
}

function modelRow(model: Model): Row {
  const cost = model.prices ? `$${amount(model.prices.prompt)} in · $${amount(model.prices.completion)} out per 1M tokens` : model.owner;
  return { id: model.id, label: model.id, detail: cost, tag: model.recommended ? { text: "recommended", tone: "success" } : undefined };
}

function amount(value: number): string {
  return value >= 0.1 ? value.toFixed(2) : String(Number(value.toPrecision(2)));
}
