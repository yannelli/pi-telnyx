import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultConfig, type CallConfig } from "../src/config.ts";
import type { ApplyEvents, SetupChoices, SetupPlan, SetupService } from "../src/setup-core.ts";
import type { Assistant } from "../src/telnyx.ts";
import { SetupWizard, type WizardResult } from "../src/ui/wizard.ts";
import { KEY, flush, keys, plainTheme, renderer, text, type, widest } from "./ui-helpers.ts";

const ready: Assistant = {
  id: "assistant-ready",
  name: "pi-telnyx voice agent",
  instructions: "{{call_instructions}}",
  greeting: "{{call_greeting}}",
  texmlAppId: "app-ready",
  dynamicVariables: {},
};
const legacy: Assistant = { id: "assistant-legacy", name: "Front desk", instructions: "Answer for Acme.", texmlAppId: "app-legacy", dynamicVariables: {} };
const choices: SetupChoices = {
  assistants: [legacy],
  numbers: [
    { id: "n1", phoneNumber: "+13125550100", connectionName: "Main IVR", connectionId: "c-ivr" },
    { id: "n2", phoneNumber: "+13125550101" },
  ],
};

interface Harness {
  wizard: SetupWizard;
  results: WizardResult[];
  plans: SetupPlan[];
  connected: string[];
}

function start(options: { envKey?: string; connect?: SetupService["connect"]; apply?: SetupService["apply"]; config?: CallConfig } = {}): Harness {
  const results: WizardResult[] = [];
  const plans: SetupPlan[] = [];
  const connected: string[] = [];
  const service: SetupService = {
    connect:
      options.connect ??
      (async (key) => {
        connected.push(key);
        return choices;
      }),
    apply:
      options.apply ??
      (async (plan: SetupPlan, config: CallConfig, events: ApplyEvents) => {
        plans.push(structuredClone(plan));
        for (const id of ["agent", "route", "save"] as const) {
          events.task(id, "running");
          events.task(id, "done");
        }
        return { ...config, assistantId: "assistant-new", texmlAppId: "app-new", from: plan.number.phoneNumber, owner: plan.owner };
      }),
  };
  const wizard = new SetupWizard(
    { config: options.config ?? defaultConfig(), envKey: options.envKey, service },
    renderer,
    plainTheme,
    keys,
    (result) => results.push(result),
  );
  return { wizard, results, plans, connected };
}

async function toAgentStep(harness: Harness): Promise<void> {
  const { wizard } = harness;
  wizard.handleInput(KEY.enter);
  type(wizard, "KEY0123456789abcdef");
  wizard.handleInput(KEY.enter);
  await flush();
  type(wizard, "Ada");
  wizard.handleInput(KEY.tab);
  type(wizard, "+1 555 123 0000");
  // The agent name is prefilled, so enter on a valid form moves on.
  wizard.handleInput(KEY.enter);
}

describe("SetupWizard", () => {
  it("walks from welcome to a saved setup and offers a test call", async () => {
    const harness = start();
    const { wizard, results, plans, connected } = harness;
    assert.match(text(wizard.render(80)), /Pi calls you, gives you a TLDR/);

    await toAgentStep(harness);
    assert.deepEqual(connected, ["KEY0123456789abcdef"]);
    const agentScreen = text(wizard.render(80));
    assert.match(agentScreen, /▸ Create a new voice agent/);
    assert.match(agentScreen, /Front desk\s+pi will update it/);
    assert.match(agentScreen, /3\/5/);

    wizard.handleInput(KEY.enter);
    const numberScreen = text(wizard.render(80));
    assert.match(numberScreen, /▸ \+1 312-555-0101\s+not routed yet/, "starts on a number nothing else uses");
    assert.match(numberScreen, /\+1 312-555-0100\s+on Main IVR/);
    wizard.handleInput(KEY.up);

    wizard.handleInput(KEY.enter);
    const review = text(wizard.render(80));
    assert.match(review, /You\s+Ada · \+1 555-123-0000/);
    assert.match(review, /1\. Create the voice agent "pi-telnyx voice agent"/);
    assert.match(review, /2\. Route \+1 312-555-0100 to the voice agent/);
    assert.match(review, /It now goes to Main IVR/);

    wizard.handleInput(KEY.enter);
    await flush();
    assert.equal(plans.length, 1);
    assert.deepEqual(plans[0]?.owner, { name: "Ada", number: "+15551230000" });
    assert.equal(plans[0]?.agentName, "Pi");
    assert.deepEqual(plans[0]?.apiKey, { key: "KEY0123456789abcdef", source: "file" });
    assert.match(text(wizard.render(80)), /Phone calls are ready/);

    wizard.handleInput(KEY.enter);
    assert.equal(results.length, 1);
    assert.equal(results[0]?.testCall, true);
    assert.equal(results[0]?.config?.assistantId, "assistant-new");
  });

  it("keeps every frame inside the terminal width", async () => {
    const harness = start();
    for (const width of [40, 72, 120]) assert.ok(widest(harness.wizard.render(width)) <= Math.min(width, 92));
    await toAgentStep(harness);
    for (const width of [40, 72, 120]) assert.ok(widest(harness.wizard.render(width)) <= Math.min(width, 92));
  });

  it("explains a rejected key and stays on the key step", async () => {
    const { wizard } = start({
      connect: async () => {
        throw new Error("Telnyx rejected this key. Copy a new one from the portal.");
      },
    });
    wizard.handleInput(KEY.enter);
    type(wizard, "KEY0123456789abcdef");
    wizard.handleInput(KEY.enter);
    await flush();
    const screen = text(wizard.render(80));
    assert.match(screen, /✕ Telnyx rejected this key/);
    assert.match(screen, /Connect Telnyx/);
  });

  it("uses TELNYX_API_KEY without asking for a key", async () => {
    const harness = start({ envKey: "KEY-from-env-1234" });
    harness.wizard.handleInput(KEY.enter);
    assert.match(text(harness.wizard.render(80)), /Using TELNYX_API_KEY from your environment/);
    harness.wizard.handleInput(KEY.enter);
    await flush();
    assert.deepEqual(harness.connected, ["KEY-from-env-1234"]);
    assert.match(text(harness.wizard.render(80)), /About you/);
  });

  it("asks before taking over an existing assistant", async () => {
    const harness = start();
    await toAgentStep(harness);
    harness.wizard.handleInput(KEY.down);
    harness.wizard.handleInput(KEY.enter);
    assert.match(text(harness.wizard.render(80)), /pi will replace the instructions and greeting of "Front desk"/);
    harness.wizard.handleInput(KEY.enter);
    assert.match(text(harness.wizard.render(80)), /Caller ID/);
  });

  it("does not create a second voice agent when a retry follows a failure", async () => {
    const attempts: SetupPlan["agent"][] = [];
    const harness = start({
      apply: async (plan, config, events) => {
        attempts.push(plan.agent);
        if (attempts.length === 1) {
          events.agentReady?.(ready);
          throw new Error("Telnyx 500 on PATCH /phone_numbers/n1: server error");
        }
        return { ...config, assistantId: ready.id };
      },
    });
    await toAgentStep(harness);
    harness.wizard.handleInput(KEY.enter);
    harness.wizard.handleInput(KEY.enter);
    harness.wizard.handleInput(KEY.enter);
    await flush();
    assert.match(text(harness.wizard.render(80)), /✕ Telnyx 500/);
    harness.wizard.handleInput(KEY.enter);
    await flush();
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1]?.kind, "existing");
    assert.match(text(harness.wizard.render(80)), /Phone calls are ready/);
  });

  it("closes from the welcome screen without saving", () => {
    const { wizard, results } = start();
    wizard.handleInput(KEY.escape);
    assert.deepEqual(results, [{ config: undefined, testCall: false }]);
  });

  it("points at the missing field instead of moving on", async () => {
    const harness = start();
    harness.wizard.handleInput(KEY.enter);
    type(harness.wizard, "KEY0123456789abcdef");
    harness.wizard.handleInput(KEY.enter);
    await flush();
    harness.wizard.handleInput(KEY.tab);
    harness.wizard.handleInput(KEY.tab);
    harness.wizard.handleInput(KEY.enter);
    assert.match(text(harness.wizard.render(80)), /Enter your first name\./);
    assert.match(text(harness.wizard.render(80)), /About you/);
  });
});
