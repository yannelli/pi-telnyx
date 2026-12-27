import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultConfig } from "../src/config.ts";
import type { CostService } from "../src/cost-service.ts";
import type { IncomingService, IncomingSettings } from "../src/incoming.ts";
import type { ModelService } from "../src/model-service.ts";
import { toProviderModels, type ModelDraft } from "../src/models.ts";
import type { Voice } from "../src/telnyx.ts";
import { Manager, type InitialScreen, type ManagerPorts } from "../src/ui/manager.ts";
import type { VoiceService } from "../src/voice-service.ts";
import { KEY, assistant, flush, keys, plainTheme, renderer, text, widest } from "./ui-helpers.ts";

const CTRL_F = "\u0006";
const voices: Voice[] = [
  { id: "Telnyx.Ultra.u1", name: "Clara", provider: "telnyx", language: "en-US", gender: "female" },
  { id: "Telnyx.Ultra.u2", name: "Asher", provider: "telnyx", language: "en", gender: "male" },
  { id: "Telnyx.Ultra.u3", name: "Lucia", provider: "telnyx", language: "es", gender: "female" },
];

interface Harness {
  screen: (width?: number) => string;
  press: (...data: string[]) => void;
  saves: ModelDraft[];
  incomingSaves: IncomingSettings[];
  asked: Array<string | undefined>;
}

async function open(initial: InitialScreen, saved = assistant()): Promise<Harness> {
  const saves: ModelDraft[] = [];
  const incomingSaves: IncomingSettings[] = [];
  const asked: Array<string | undefined> = [];
  const models: ModelService = {
    load: async () => saved,
    models: async () => [
      { id: "zai-org/GLM-5.3-Flash", owner: "Telnyx", recommended: true, prices: { prompt: 1.35, cached: 0.27, completion: 4.5 } },
      { id: "zai-org/GLM-5.2", owner: "Telnyx", recommended: false },
      { id: "openai/gpt-4o", owner: "OpenAI", recommended: false },
    ],
    keys: async () => ["my-openai"],
    providerModels: async (_baseUrl, key) => {
      asked.push(key);
      if (!key) throw new Error("needs a key");
      return toProviderModels([{ id: "x/fast", supported_parameters: ["tools"], pricing: { prompt: "0.000001", completion: "0.000002" } }], "OpenRouter");
    },
    save: async (current, draft) => {
      saves.push(structuredClone(draft));
      return current;
    },
  };
  const incoming: IncomingService = {
    load: async () => ({ assistant: assistant(), app: {}, numberId: "n1", settings: { atOnce: undefined, spam: "disabled", webCalls: true, sayOwner: false } }),
    save: async (loaded, next) => {
      incomingSaves.push({ ...next });
      return { ...loaded, settings: next };
    },
  };
  const costs: CostService = {
    load: async () => ({
      prices: { engine: 0.05, callFee: 0.002, usNetwork: 0.005, noise: { aicoustics: 0.003 }, voicemailCheck: 0.0065, voices: [] },
      speeds: [{ versionId: "version-1", medianMs: 1100, slowMs: 1900 }],
      tokenPrices: (choice) => choice?.prices ?? (choice?.baseUrl ? undefined : { prompt: 1.35, cached: 0.27, completion: 4.5 }),
    }),
    forget: () => {},
    test: async () => ({ modelMs: 420, voiceMs: 210 }),
  };
  const ports: ManagerPorts = {
    config: { ...defaultConfig(), assistantId: "assistant-1", texmlAppId: "app-1", from: "+13125550100", owner: { name: "Ada", number: "+15551230000" } },
    keySource: "file",
    calls: [],
    live: () => [],
    saveConfig: async () => {},
    clearHistory: async () => {},
    verify: async () => ({ assistant: assistant() }),
    voice: { load: async () => assistant(), voices: async () => voices } as unknown as VoiceService,
    models,
    incoming,
    costs,
  };
  const manager = new Manager(ports, renderer, plainTheme, keys, () => {}, initial);
  await flush();
  return {
    screen: (width = 92) => text(manager.render(width)),
    // pi draws before it takes a key.
    press: (...data) =>
      data.forEach((item) => {
        manager.render(92);
        manager.handleInput(item);
      }),
    saves,
    incomingSaves,
    asked,
  };
}

describe("voice filter", () => {
  it("narrows the list by the values Telnyx returned", async () => {
    const { screen, press } = await open("voice");
    press(KEY.enter);
    await flush();
    assert.match(screen(), /3 of 3/);
    press(CTRL_F, KEY.right);
    assert.match(screen(), /Filter voices.*2 voices/);
    assert.match(screen(), /▸ Language\s+English/);
    press(KEY.down, KEY.right, KEY.escape);
    assert.match(screen(), /1 of 3/);
    assert.match(screen(), /Only {2}English · female/);
    assert.match(screen(), /▸ Clara/);
    press(CTRL_F, "c", KEY.escape);
    assert.match(screen(), /3 of 3/);
  });
});

describe("model screen", () => {
  it("picks a Telnyx model and shows the cost before saving", async () => {
    const { screen, press, saves } = await open("model");
    assert.match(screen(), /▸ Main model\s+GLM-5\.3-Flash · Telnyx/);
    assert.match(screen(), /About \$0\.07 a minute · \$0\.34 for 5 minutes/);
    press(KEY.enter);
    await flush();
    assert.match(screen(), /With your own key\s*│\n.*OpenRouter\s+https:\/\/openrouter\.ai\/api\/v1/);
    assert.match(screen(), /▸ zai-org\/GLM-5\.3-Flash\s+\$1\.35 in · \$4\.50 out per 1M tokens\s+recommended/);
    press(KEY.down, KEY.enter);
    assert.match(screen(), /Main model\s+GLM-5\.2 · Telnyx\s+●/);
    press("s");
    await flush();
    assert.equal(saves[0]?.main?.id, "zai-org/GLM-5.2");
  });

  it("sets an OpenRouter backup with a pasted key", async () => {
    const { screen, press, saves, asked } = await open("model");
    press(KEY.down, KEY.enter);
    await flush();
    press(KEY.enter);
    assert.match(screen(), /Base URL\s*│\n.*https:\/\/openrouter\.ai\/api\/v1/);
    press(KEY.enter);
    await flush();
    assert.match(screen(), /▸ Paste a new key[\s\S]*Stored in Telnyx\s*│\n.*my-openai/);
    press(KEY.enter, "sk-or-0123456789", KEY.enter);
    await flush();
    assert.ok(!screen().includes("sk-or"), "the key is never shown");
    assert.deepEqual(asked, ["sk-or-0123456789"]);
    press(KEY.enter);
    assert.match(screen(), /Backup model\s+fast · OpenRouter\s+●/);
    press("s");
    await flush();
    assert.equal(saves[0]?.backup?.newKey, "sk-or-0123456789");
    press("x");
    assert.match(screen(), /Backup model\s+none/);
  });

  it("starts on the key the model already uses", async () => {
    const { screen, press } = await open("model", assistant({ models: { model: "zai-org/GLM-5.2", external_llm: { model: "x/fast", base_url: "https://openrouter.ai/api/v1", llm_api_key_ref: "my-openai" } } }));
    press(KEY.enter);
    await flush();
    press(KEY.enter, KEY.enter);
    await flush();
    assert.match(screen(), /▸ my-openai/);
  });

  it("takes a typed model id when Telnyx holds the key", async () => {
    const { screen, press, saves } = await open("model");
    press(KEY.enter);
    await flush();
    press("openai", KEY.enter, KEY.enter);
    await flush();
    press("my-openai", KEY.enter);
    await flush();
    assert.match(screen(), /Telnyx holds this key, so pi cannot list the models\. Type the model's id\./);
    press("gpt-6-luna");
    assert.match(screen(), /▸ Use "gpt-6-luna"\s+as typed/);
    press(KEY.enter, "s");
    await flush();
    assert.deepEqual(saves[0]?.main, { id: "gpt-6-luna", baseUrl: "https://api.openai.com/v1", keyRef: "my-openai", prices: undefined });
  });
});

describe("incoming and cost screens", () => {
  it("changes a protection and saves it", async () => {
    const { screen, press, incomingSaves } = await open("incoming");
    assert.match(screen(), /They never\s+│\n│ reach pi|They never reach pi/);
    assert.match(screen(), /▸ Calls at once\s+no limit/);
    press(KEY.right);
    assert.match(screen(), /Calls at once\s+1\s+●/);
    press(KEY.down, KEY.down, KEY.left, "s");
    await flush();
    assert.deepEqual(incomingSaves, [{ atOnce: 1, spam: "disabled", webCalls: false, sayOwner: false }]);
  });

  it("breaks the cost down and measures the reply time", async () => {
    const { screen, press } = await open("cost");
    assert.match(screen(), /Voice engine\s+\$0\.05/);
    assert.match(screen(), /A minute\s+about \$0\.07/);
    assert.match(screen(), /Replies in about 1\.1 s, 1\.9 s at the slow end \(1 call with these settings\)/);
    press("t");
    await flush();
    assert.match(screen(), /model 0\.4 s \+ voice 0\.2 s/);
  });

  it("fits narrow terminals", async () => {
    for (const id of ["voice", "model", "incoming", "cost"] as const) {
      const { screen } = await open(id);
      for (const width of [40, 60, 100]) assert.ok(widest(screen(width).split("\n")) <= width, `${id} at ${width}`);
    }
  });
});
