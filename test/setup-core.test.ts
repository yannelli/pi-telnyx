import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { configPaths, defaultConfig, loadApiKey, loadConfig, type ConfigPaths } from "../src/config.ts";
import { applyPlan, planTasks, readiness, type SetupPlan, type TaskState } from "../src/setup-core.ts";
import { TelnyxClient, type Assistant } from "../src/telnyx.ts";
import { mockTelnyx, type MockTelnyx } from "./mock-telnyx.ts";
import { assistant } from "./ui-helpers.ts";

const ready: Assistant = assistant({ id: "assistant-ready", name: "Desk", texmlAppId: "app-ready" });

function plan(overrides: Partial<SetupPlan> = {}): SetupPlan {
  return {
    apiKey: { key: "KEY-test-1234567890", source: "file" },
    owner: { name: "Ada", number: "+15551230000" },
    agentName: "Pi",
    agent: { kind: "create" },
    number: { id: "n1", phoneNumber: "+13125550100", connectionId: "c-ivr", connectionName: "Main IVR" },
    ...overrides,
  };
}

let dir: string;
let paths: ConfigPaths;
let mock: MockTelnyx | undefined;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "pi-telnyx-setup-"));
  paths = configPaths(dir);
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

describe("planTasks", () => {
  it("creates, routes, and saves for a new voice agent", () => {
    const tasks = planTasks(plan());
    assert.deepEqual(tasks.map((task) => task.id), ["agent", "protect", "route", "save"]);
    assert.match(tasks[2]?.note ?? "", /It now goes to Main IVR/);
  });

  it("skips routing when the number is already on the voice agent", () => {
    const tasks = planTasks(plan({ agent: { kind: "existing", assistant: ready }, number: { id: "n2", phoneNumber: "+13125550101", connectionId: "app-ready" } }));
    assert.deepEqual(tasks.map((task) => task.id), ["agent", "save"]);
    assert.equal(tasks[0]?.label, 'Use the voice agent "Desk"');
  });

  it("warns before rewriting an existing assistant", () => {
    const legacy = { ...ready, instructions: "Answer for Acme." };
    assert.equal(readiness(legacy), "update");
    assert.equal(readiness({ ...ready, texmlAppId: undefined }), "no-line");
    assert.match(planTasks(plan({ agent: { kind: "existing", assistant: legacy } }))[0]?.note ?? "", /voice, model, and tools stay/);
  });
});

describe("applyPlan", () => {
  it("creates the assistant, routes the number, and saves config and key", async () => {
    mock = await mockTelnyx((request) => {
      if (request.method === "POST" && request.path === "/v2/ai/assistants") {
        return { body: { id: "assistant-new", name: "pi-telnyx voice agent", instructions: "{{call_instructions}}", greeting: "{{call_greeting}}", telephony_settings: { default_texml_app_id: "app-new" } } };
      }
      if (request.method === "PATCH" && request.path === "/v2/phone_numbers/n1") return { body: { data: { id: "n1", connection_id: "app-new" } } };
      return undefined;
    });
    const states: string[] = [];
    let readyAgent: Assistant | undefined;
    const client = new TelnyxClient({ apiKey: "KEY-test-1234567890", baseUrl: mock.baseUrl });
    const saved = await applyPlan(client, paths, plan(), { ...defaultConfig(), discloseAI: false }, {
      task: (id, state: TaskState) => states.push(`${id}:${state}`),
      agentReady: (assistant) => {
        readyAgent = assistant;
      },
    });

    assert.deepEqual(states, ["agent:running", "agent:done", "protect:running", "protect:skipped", "route:running", "route:done", "save:running", "save:done"]);
    assert.equal(readyAgent?.id, "assistant-new");
    const created = mock.requests.find((request) => request.path === "/v2/ai/assistants")?.body as Record<string, unknown>;
    assert.equal(created.instructions, "{{call_instructions}}");
    assert.equal((created.dynamic_variables as Record<string, string>).call_greeting, "Hi, this is Pi. This line only makes outgoing calls.");
    assert.deepEqual(mock.requests.find((request) => request.method === "PATCH")?.body, { connection_id: "app-new" });

    assert.equal(saved.assistantId, "assistant-new");
    assert.equal(saved.texmlAppId, "app-new");
    assert.equal(saved.from, "+13125550100");
    assert.deepEqual((await loadConfig(paths)).owner, { name: "Ada", number: "+15551230000" });
    assert.deepEqual(await loadApiKey(paths, {}), { key: "KEY-test-1234567890", source: "file" });
  });

  it("stops at the failing task and reports it", async () => {
    mock = await mockTelnyx(() => ({ status: 422, body: { errors: [{ title: "Invalid parameter", detail: "model" }] } }));
    const states: string[] = [];
    const client = new TelnyxClient({ apiKey: "KEY-test-1234567890", baseUrl: mock.baseUrl });
    await assert.rejects(
      applyPlan(client, configPaths(join(dir, "fail")), plan(), defaultConfig(), { task: (id, state) => states.push(`${id}:${state}`) }),
      /Invalid parameter: model/,
    );
    assert.deepEqual(states, ["agent:running", "agent:failed"]);
  });
});
