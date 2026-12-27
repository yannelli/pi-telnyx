import { record, text } from "./shapes.ts";
import type { Assistant, AssistantModels } from "./telnyx.ts";

/** US dollars per million tokens. */
export interface TokenPrices {
  prompt: number;
  cached: number;
  completion: number;
}

export interface Model {
  id: string;
  /** Telnyx for models on its own GPUs, otherwise the company behind the model. */
  owner: string;
  recommended: boolean;
  prices?: TokenPrices;
}

/** The model a voice agent talks with, on Telnyx or behind another OpenAI-compatible URL. */
export interface ModelChoice {
  id: string;
  /** Set for models outside Telnyx. */
  baseUrl?: string;
  /** The Telnyx integration secret that holds the provider's API key. */
  keyRef?: string;
  /** A key the user pasted. Saving stores it in Telnyx and sets keyRef. */
  newKey?: string;
  prices?: TokenPrices;
}

export interface ModelDraft {
  main: ModelChoice | undefined;
  /** Takes over when the main model's provider is down. */
  backup: ModelChoice | undefined;
}

export interface Provider {
  id: "openrouter" | "openai" | "custom";
  name: string;
  baseUrl: string;
}

export const PROVIDERS: readonly Provider[] = [
  { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { id: "custom", name: "Another provider", baseUrl: "" },
];

/** Telnyx calls the endpoint from its own servers, so it must be public. */
export function publicUrlError(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Enter a full URL, such as https://api.example.com/v1.";
  }
  if (url.protocol !== "https:") return "Use https. The API key travels with every request.";
  if (url.username || url.password) return "Leave the key out of the URL. pi asks for it next.";
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[)/.test(url.hostname) || url.hostname.endsWith(".local")) {
    return "Telnyx cannot reach this address. Use a public one.";
  }
  return undefined;
}

export function providerName(baseUrl: string): string {
  return PROVIDERS.find((provider) => provider.baseUrl === baseUrl.replace(/\/+$/, ""))?.name ?? new URL(baseUrl).hostname;
}

/** "zai-org/GLM-5.3-Flash" as "GLM-5.3-Flash · Telnyx". */
export function modelName(choice: ModelChoice | undefined): string {
  if (!choice) return "none";
  const short = choice.id.slice(choice.id.lastIndexOf("/") + 1);
  return `${short} · ${choice.baseUrl ? providerName(choice.baseUrl) : "Telnyx"}`;
}

export function sameModel(a: ModelChoice | undefined, b: ModelChoice | undefined): boolean {
  return a?.id === b?.id && a?.baseUrl === b?.baseUrl && a?.keyRef === b?.keyRef && a?.newKey === b?.newKey;
}

export function readModels(assistant: Pick<Assistant, "models">): ModelDraft {
  return { main: readChoice(assistant.models), backup: readChoice(assistant.models.fallback_config) };
}

function readChoice(value: AssistantModels | Record<string, unknown> | undefined): ModelChoice | undefined {
  const fields = record(value);
  const external = record(fields.external_llm);
  const externalId = text(external.model);
  const baseUrl = text(external.base_url);
  if (externalId && baseUrl) return { id: externalId, baseUrl, keyRef: text(external.llm_api_key_ref) };
  const id = text(fields.model);
  return id ? { id, keyRef: text(fields.llm_api_key_ref) } : undefined;
}

/**
 * The body for POST /ai/assistants/{id} with only the changed model fields. Null clears a field, since Telnyx keeps
 * the stored value of a field that is left out.
 */
export function modelsBody(before: AssistantModels, draft: ModelDraft): Record<string, unknown> {
  const stored = readModels({ models: before });
  const body: Record<string, unknown> = {};
  if (draft.main && !sameModel(stored.main, draft.main)) {
    Object.assign(body, choiceBody(draft.main, before));
    if (draft.main.baseUrl) {
      if (before.llm_api_key_ref) body.llm_api_key_ref = null;
    } else {
      if (before.external_llm) body.external_llm = null;
      if (before.llm_api_key_ref && !draft.main.keyRef) body.llm_api_key_ref = null;
    }
  }
  if (!sameModel(stored.backup, draft.backup)) {
    body.fallback_config = draft.backup ? choiceBody(draft.backup, record(before.fallback_config)) : null;
  }
  return body;
}

function choiceBody(choice: ModelChoice, before: AssistantModels): Record<string, unknown> {
  if (!choice.baseUrl) return { model: choice.id, ...(choice.keyRef ? { llm_api_key_ref: choice.keyRef } : {}) };
  // Headers and other options belong to one endpoint, so they stay only while the endpoint does.
  const stored = record(before.external_llm);
  const kept = stored.base_url === choice.baseUrl ? Object.fromEntries(Object.entries(stored).filter(([, value]) => value !== null)) : {};
  delete kept.llm_api_key_ref;
  // Telnyx keeps headers that are left out, and the next provider must not get them.
  if (stored.extra_headers && !kept.base_url) kept.extra_headers = null;
  return {
    external_llm: {
      ...kept,
      model: choice.id,
      base_url: choice.baseUrl,
      ...(choice.keyRef ? { llm_api_key_ref: choice.keyRef, authentication_method: "token" } : {}),
    },
  };
}

/** The models the account can use for conversation, with Telnyx's recommendations first. */
export function toModels(items: readonly unknown[]): Model[] {
  return items
    .map((value): Model | undefined => {
      const item = record(value);
      const id = text(item.id);
      if (!id || (item.task !== undefined && item.task !== "text-generation")) return undefined;
      return { id, owner: text(item.owned_by) ?? "Telnyx", recommended: item.recommended_for_assistants === true, prices: telnyxPrices(item.pricing) };
    })
    .filter((model): model is Model => model !== undefined)
    .sort((a, b) => Number(b.recommended) - Number(a.recommended) || Number(b.owner === "Telnyx") - Number(a.owner === "Telnyx") || a.id.localeCompare(b.id));
}

function telnyxPrices(value: unknown): TokenPrices | undefined {
  const prices = record(value);
  return prices.unit === undefined || prices.unit === "1M_tokens" ? toPrices(prices.prompt, prices.cached_prompt, prices.completion, 1) : undefined;
}

/** The chat models behind an OpenAI-compatible /models endpoint. OpenRouter adds prices per token. */
export function toProviderModels(items: readonly unknown[], owner: string): Model[] {
  return items
    .map((value): Model | undefined => {
      const item = record(value);
      const id = text(item.id);
      if (!id || !canTalk(id, item)) return undefined;
      const prices = record(item.pricing);
      return { id, owner, recommended: false, prices: toPrices(prices.prompt, prices.input_cache_read, prices.completion, 1_000_000) };
    })
    .filter((model): model is Model => model !== undefined)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The voice agent hangs up with a tool, so a model that is known to lack tools is left out. */
function canTalk(id: string, item: Record<string, unknown>): boolean {
  const supported = item.supported_parameters;
  if (Array.isArray(supported)) return supported.includes("tools");
  return !/(embed|whisper|tts|transcribe|dall-e|image|audio|realtime|moderation|sora|search|instruct|davinci|babbage|codex)/i.test(id);
}

function toPrices(prompt: unknown, cached: unknown, completion: unknown, scale: number): TokenPrices | undefined {
  const input = Number(prompt ?? NaN) * scale;
  const output = Number(completion ?? NaN) * scale;
  if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return undefined;
  const cachedInput = Number(cached ?? NaN) * scale;
  return { prompt: input, cached: Number.isFinite(cachedInput) ? cachedInput : input, completion: output };
}
