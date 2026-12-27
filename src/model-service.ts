import type { TelnyxClient, Assistant } from "./telnyx.ts";
import { modelsBody, providerName, readModels, toModels, toProviderModels, type Model, type ModelChoice, type ModelDraft } from "./models.ts";
import { list, record, text } from "./shapes.ts";

const PROVIDER_TIMEOUT_MS = 15_000;

/** What the Model screen does with Telnyx and with the model providers. */
export interface ModelService {
  load(): Promise<Assistant>;
  models(): Promise<Model[]>;
  /** The names of the provider keys stored in Telnyx. Telnyx never returns the keys themselves. */
  keys(): Promise<string[]>;
  /** The provider's own list. Some providers need a key for it. */
  providerModels(baseUrl: string, key?: string): Promise<Model[]>;
  save(assistant: Assistant, draft: ModelDraft): Promise<Assistant>;
}

export function telnyxModelService(client: TelnyxClient, assistantId: string): ModelService {
  let models: Promise<Model[]> | undefined;
  return {
    async load() {
      const assistant = await client.getAssistant(assistantId);
      if (!assistant) throw new Error("The voice agent no longer exists in Telnyx. Run setup again.");
      return assistant;
    },
    models() {
      models ??= client.request("GET", "/ai/openai/models", {}).then((body) => toModels(list(body)));
      models.catch(() => (models = undefined));
      return models;
    },
    keys: () => listKeys(client),
    providerModels,
    async save(assistant, draft) {
      await storeNewKeys(client, draft);
      const saved = await client.updateAssistant(assistant.id, modelsBody(assistant.models, draft));
      const now = readModels(saved);
      const kept = (["main", "backup"] as const).filter((slot) => now[slot]?.id !== draft[slot]?.id || now[slot]?.baseUrl !== draft[slot]?.baseUrl);
      if (kept.length > 0) throw new Error(`Telnyx kept the old ${kept.join(" and ")} model. Change it in the Telnyx portal.`);
      return saved;
    },
  };
}

async function listKeys(client: TelnyxClient): Promise<string[]> {
  return (await client.requestAll("/integration_secrets")).map((item) => text(record(item).identifier)).filter((name): name is string => name !== undefined);
}

/**
 * Stores pasted keys as Telnyx integration secrets. Each choice switches to the stored name right away, so a retry
 * after a failed save does not store the key twice.
 */
async function storeNewKeys(client: TelnyxClient, draft: ModelDraft): Promise<void> {
  const choices = [draft.main, draft.backup].filter((choice): choice is ModelChoice & { newKey: string } => Boolean(choice?.newKey));
  if (choices.length === 0) return;
  const taken = new Set(await listKeys(client));
  const stored = new Map<string, string>();
  for (const choice of choices) {
    let name = stored.get(choice.newKey);
    if (!name) {
      name = freeName(`pi-telnyx-${choice.baseUrl ? providerName(choice.baseUrl) : choice.id.split("/")[0]}`, taken);
      await client.request("POST", "/integration_secrets", { body: { identifier: name, type: "bearer", token: choice.newKey } });
      taken.add(name);
      stored.set(choice.newKey, name);
    }
    choice.keyRef = name;
    delete (choice as ModelChoice).newKey;
  }
}

function freeName(wanted: string, taken: ReadonlySet<string>): string {
  const base = wanted.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let name = base;
  for (let number = 2; taken.has(name); number++) name = `${base}-${number}`;
  return name;
}

/** GET {base}/models, as OpenAI-compatible providers serve it. */
export async function providerModels(baseUrl: string, key?: string): Promise<Model[]> {
  const owner = providerName(baseUrl);
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
    headers: { Accept: "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403) throw new Error(key ? `${owner} rejected this key.` : `${owner} needs a key to list its models.`);
  if (!response.ok) throw new Error(`${owner} answered ${response.status} for its model list.`);
  return toProviderModels(list(await response.json()), owner);
}
