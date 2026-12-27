import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { providerModels, telnyxModelService } from "../src/model-service.ts";
import { modelName, modelsBody, publicUrlError, readModels, toModels, toProviderModels, type ModelDraft } from "../src/models.ts";
import { TelnyxClient } from "../src/telnyx.ts";
import { mockTelnyx, type MockTelnyx } from "./mock-telnyx.ts";
import { assistant } from "./ui-helpers.ts";

const OPENROUTER = "https://openrouter.ai/api/v1";
let mock: MockTelnyx | undefined;

afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

describe("model lists", () => {
  it("puts recommended Telnyx models first and drops embeddings", () => {
    const models = toModels([
      { id: "openai/gpt-4o", owned_by: "OpenAI", task: "text-generation" },
      { id: "thenlper/gte-large", owned_by: "Telnyx", task: "feature-extraction" },
      { id: "zai-org/GLM-5.2", owned_by: "Telnyx", task: "text-generation" },
      { id: "zai-org/GLM-5.3-Flash", owned_by: "Telnyx", recommended_for_assistants: true, pricing: { prompt: "1.35", cached_prompt: "0.27", completion: "4.5", unit: "1M_tokens" } },
    ]);
    assert.deepEqual(models.map((model) => model.id), ["zai-org/GLM-5.3-Flash", "zai-org/GLM-5.2", "openai/gpt-4o"]);
    assert.deepEqual(models[0]?.prices, { prompt: 1.35, cached: 0.27, completion: 4.5 });
  });

  it("keeps OpenRouter models that can use tools, with prices per million tokens", () => {
    const models = toProviderModels(
      [
        { id: "anthropic/claude", supported_parameters: ["tools"], pricing: { prompt: "0.000001", completion: "0.000005" } },
        { id: "some/writer", supported_parameters: ["temperature"] },
        { id: "gpt-4o-transcribe" },
      ],
      "OpenRouter",
    );
    assert.deepEqual(models.map((model) => model.id), ["anthropic/claude"]);
    assert.deepEqual(models[0]?.prices, { prompt: 1, cached: 1, completion: 5 });
  });

  it("allows only public https endpoints", () => {
    assert.equal(publicUrlError(OPENROUTER), undefined);
    for (const url of ["http://api.example.com/v1", "https://localhost/v1", "https://192.168.1.4/v1", "https://key@api.example.com/v1", "api.example.com"]) {
      assert.ok(publicUrlError(url), url);
    }
  });
});

describe("modelsBody", () => {
  it("switches to a custom endpoint and back, clearing what the other one used", () => {
    const before = { model: "openai/gpt-4o", llm_api_key_ref: "openai-key" };
    assert.deepEqual(modelsBody(before, { main: { id: "x/y", baseUrl: OPENROUTER, keyRef: "router" }, backup: undefined }), {
      external_llm: { model: "x/y", base_url: OPENROUTER, llm_api_key_ref: "router", authentication_method: "token" },
      llm_api_key_ref: null,
    });
    const external = { model: "zai-org/GLM-5.2", external_llm: { model: "x/y", base_url: OPENROUTER, extra_headers: { "x-team": "a" } } };
    assert.deepEqual(modelsBody(external, { main: { id: "zai-org/GLM-5.2" }, backup: undefined }), { model: "zai-org/GLM-5.2", external_llm: null });
    const renamed = modelsBody(external, { main: { id: "x/z", baseUrl: OPENROUTER }, backup: undefined }).external_llm as Record<string, unknown>;
    assert.deepEqual(renamed, { model: "x/z", base_url: OPENROUTER, extra_headers: { "x-team": "a" } });
    const moved = modelsBody(external, { main: { id: "x/z", baseUrl: "https://api.example.com/v1" }, backup: undefined }).external_llm as Record<string, unknown>;
    assert.equal(moved.extra_headers, null, "one provider's headers never go to another");
  });

  it("sets and removes the backup without touching the main model", () => {
    const main = { id: "zai-org/GLM-5.3-Flash" };
    assert.deepEqual(modelsBody({ model: main.id }, { main, backup: { id: "zai-org/GLM-5.2" } }), { fallback_config: { model: "zai-org/GLM-5.2" } });
    assert.deepEqual(modelsBody({ model: main.id, fallback_config: { model: "zai-org/GLM-5.2" } }, { main, backup: undefined }), { fallback_config: null });
    assert.deepEqual(modelsBody({ model: main.id }, { main, backup: undefined }), {});
  });

  it("reads the choices back", () => {
    const models = readModels(assistant({ models: { model: "a/b", external_llm: { model: "x/y", base_url: OPENROUTER, llm_api_key_ref: "router" }, fallback_config: { model: "a/b" } } }));
    assert.equal(modelName(models.main), "y · OpenRouter");
    assert.equal(modelName(models.backup), "b · Telnyx");
  });
});

describe("telnyxModelService", () => {
  const telnyx = async (keepsOld: boolean) => {
    mock = await mockTelnyx((request) => {
      if (request.path === "/v2/integration_secrets" && request.method === "GET") return { body: { data: [{ identifier: "pi-telnyx-openrouter" }] } };
      if (request.path === "/v2/integration_secrets") return { body: { data: { id: "s1" } } };
      if (request.path === "/v2/ai/assistants/assistant-1") return { body: { id: "assistant-1", name: "a", ...(keepsOld ? { model: "zai-org/GLM-5.2" } : (request.body as object)) } };
      return undefined;
    });
    return telnyxModelService(new TelnyxClient({ apiKey: "test-key", baseUrl: mock.baseUrl }), "assistant-1");
  };

  it("says so when Telnyx keeps the old model", async () => {
    const service = await telnyx(true);
    await assert.rejects(service.save(assistant(), { main: { id: "zai-org/GLM-5.3-Turbo" }, backup: undefined }), /kept the old main model/);
  });

  it("stores one pasted key under a free name and reuses it for both models", async () => {
    const service = await telnyx(false);
    const draft: ModelDraft = { main: { id: "x/y", baseUrl: OPENROUTER, newKey: "sk-or-secret" }, backup: { id: "x/z", baseUrl: OPENROUTER, newKey: "sk-or-secret" } };
    await service.save(assistant(), draft);
    const posts = (mock as MockTelnyx).requests.filter((request) => request.method === "POST");
    assert.deepEqual(posts[0]?.body, { identifier: "pi-telnyx-openrouter-2", type: "bearer", token: "sk-or-secret" });
    assert.equal(posts.length, 2);
    const saved = JSON.stringify(posts[1]?.body);
    assert.equal(saved.match(/pi-telnyx-openrouter-2/g)?.length, 2);
    assert.ok(!saved.includes("sk-or-secret"), "the key itself never goes into the assistant");
    assert.equal(draft.main?.newKey, undefined);
  });

  it("says whose key was rejected", async () => {
    mock = await mockTelnyx(() => ({ status: 401, body: {} }));
    await assert.rejects(providerModels(mock.baseUrl, "bad"), /rejected this key/);
  });
});
