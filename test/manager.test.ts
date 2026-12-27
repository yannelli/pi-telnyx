import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultConfig, type CallConfig } from "../src/config.ts";
import type { CallEntry } from "../src/store.ts";
import type { LiveCall } from "../src/ui/live.ts";
import { Manager, type ManagerAction, type ManagerPorts } from "../src/ui/manager.ts";
import { KEY, assistant, flush, keys, plainTheme, renderer, text, type, widest } from "./ui-helpers.ts";

function configured(): CallConfig {
  return {
    ...defaultConfig(),
    assistantId: "assistant-1",
    texmlAppId: "app-1",
    from: "+13125550100",
    owner: { name: "Ada", number: "+15551230000" },
    contacts: { Grace: "+15559870000" },
  };
}

const entry: CallEntry = {
  purpose: "the Friday release",
  record: {
    callId: "v3:call-1",
    to: "+15551230000",
    toName: "Ada",
    from: "+13125550100",
    questions: ["Ship on Friday?"],
    startedAt: "2026-12-26T14:02:00.000Z",
    outcome: "completed",
    durationSecs: 134,
    transcript: [
      { speaker: "agent", text: "Hi Ada, it's Pi. Got a minute?" },
      { speaker: "callee", text: "Sure. Ship it Friday." },
    ],
  },
};

interface Harness {
  manager: Manager;
  actions: ManagerAction[];
  saved: CallConfig[];
  ports: ManagerPorts;
}

function open(config: CallConfig, extra: Partial<ManagerPorts> = {}): Harness {
  const actions: ManagerAction[] = [];
  const saved: CallConfig[] = [];
  const ports: ManagerPorts = {
    config,
    keySource: "file",
    calls: [entry],
    live: () => [],
    saveConfig: async (next) => {
      saved.push(structuredClone(next));
    },
    clearHistory: async () => {},
    verify: async () => ({ assistant: assistant() }),
    voice: undefined,
    models: undefined,
    incoming: undefined,
    costs: undefined,
    ...extra,
  };
  const manager = new Manager(ports, renderer, plainTheme, keys, (action) => actions.push(action));
  return { manager, actions, saved, ports };
}

describe("Manager home", () => {
  it("shows a checklist and starts on Call me now when setup is complete", async () => {
    const { manager, actions } = open(configured());
    await flush();
    const screen = text(manager.render(90));
    assert.match(screen, /● ready/);
    assert.match(screen, /✓ Voice agent\s+Pi · assistant-1/);
    assert.match(screen, /✓ Calls from\s+\+1 312-555-0100/);
    assert.match(screen, /✓ Calls you\s+Ada · \+1 555-123-0000/);
    assert.match(screen, /▸ Call me now/);
    assert.ok(widest(manager.render(90)) <= 90);
    manager.handleInput(KEY.enter);
    assert.deepEqual(actions, [{ kind: "test" }]);
    manager.dispose();
  });

  it("leads with setup when pi is not set up yet", () => {
    const { manager, actions } = open(defaultConfig(), { keySource: undefined, calls: [] });
    const screen = text(manager.render(90));
    assert.match(screen, /○ not set up/);
    assert.match(screen, /✕ Calls from\s+not set up/);
    assert.match(screen, /▸ Set up phone calls/);
    manager.handleInput(KEY.enter);
    assert.deepEqual(actions, [{ kind: "setup" }]);
  });

  it("reports a voice agent that Telnyx says is broken", async () => {
    const { manager } = open(configured(), { verify: async () => ({ problem: "The voice agent no longer exists in Telnyx. Run setup again." }) });
    await flush();
    const screen = text(manager.render(100));
    assert.match(screen, /✕ needs attention/);
    assert.match(screen, /✕ Voice agent\s+The voice agent no longer exists/);
  });

  it("lists live calls with a hang-up entry", () => {
    const live: LiveCall = { callId: "v3:live", who: "Grace", purpose: "staging reset", startedAt: Date.now() - 65_000, phase: "connected", background: true };
    const { manager, actions } = open(configured(), { live: () => [live] });
    const screen = text(manager.render(90));
    assert.match(screen, /● LIVE 1:0\d {2}Grace · staging reset/);
    manager.handleInput(KEY.up);
    assert.match(text(manager.render(90)), /▸ Hang up on Grace/);
    manager.handleInput(KEY.enter);
    assert.deepEqual(actions, [{ kind: "hangup", callId: "v3:live" }]);
  });

  it("closes on escape", () => {
    const { manager, actions } = open(configured());
    manager.handleInput(KEY.escape);
    assert.deepEqual(actions, [{ kind: "close" }]);
  });
});

describe("Manager screens", () => {
  it("adds a contact", async () => {
    const { manager, saved } = open(configured());
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.enter);
    assert.match(text(manager.render(90)), /pi-telnyx › Contacts/);
    assert.match(text(manager.render(90)), /Grace\s+\+1 555-987-0000/);
    manager.handleInput(KEY.enter);
    assert.match(text(manager.render(90)), /New contact/);
    type(manager, "Lin");
    manager.handleInput(KEY.tab);
    type(manager, "+44 20 7123 4567");
    manager.handleInput(KEY.enter);
    await flush();
    assert.deepEqual(saved.at(-1)?.contacts, { Grace: "+15559870000", Lin: "+442071234567" });
    assert.match(text(manager.render(90)), /Saved Lin\./);
    assert.match(text(manager.render(90)), /Lin\s+\+442071234567/);
  });

  it("rejects a contact named after the owner alias", () => {
    const { manager, saved } = open(configured());
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.enter);
    manager.handleInput("a");
    type(manager, "me");
    manager.handleInput(KEY.tab);
    type(manager, "+15550001111");
    manager.handleInput(KEY.enter);
    assert.match(text(manager.render(90)), /"me" means you/);
    assert.equal(saved.length, 0);
  });

  it("deletes a contact after a second d", async () => {
    const { manager, saved } = open(configured());
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.enter);
    manager.handleInput(KEY.down);
    manager.handleInput("d");
    assert.match(text(manager.render(90)), /Press d again to delete Grace\./);
    manager.handleInput("d");
    await flush();
    assert.deepEqual(saved.at(-1)?.contacts, {});
  });

  it("opens a transcript from recent calls", () => {
    const { manager } = open(configured());
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.enter);
    assert.match(text(manager.render(90)), /Ada\s+.*2:14 · the Friday release\s+answered/);
    manager.handleInput(KEY.enter);
    const transcript = text(manager.render(90));
    assert.match(transcript, /pi-telnyx › Ada/);
    assert.match(transcript, /1\. Ship on Friday\?/);
    assert.match(transcript, /Pi\s+Hi Ada, it's Pi\. Got a minute\?/);
    assert.match(transcript, /Ada\s+Sure\. Ship it Friday\./);
    manager.handleInput(KEY.escape);
    assert.match(text(manager.render(90)), /pi-telnyx › Recent calls/);
  });

  it("saves the AI disclosure and recording notice independently", async () => {
    const { manager, saved } = open(configured());
    try {
      for (let i = 0; i < 3; i++) manager.handleInput(KEY.down);
      manager.handleInput(KEY.enter);
      for (let i = 0; i < 4; i++) manager.handleInput(KEY.down);
      assert.match(text(manager.render(90)), /▸ AI disclosure\s+on/);
      manager.handleInput(KEY.left);
      manager.handleInput(KEY.down);
      assert.match(text(manager.render(42)), /▸ Recording notice\s+on/);
      manager.handleInput(KEY.enter);
      await flush();
      assert.deepEqual(saved.map((config) => [config.discloseAI, config.announceRecording]), [[false, true], [false, false]]);
      for (const width of [42, 100]) assert.ok(widest(manager.render(width)) <= width);
    } finally {
      manager.dispose();
    }
  });

  it("changes settings with the arrow keys and saves each change", async () => {
    const { manager, saved } = open(configured());
    for (let index = 0; index < 3; index++) manager.handleInput(KEY.down);
    manager.handleInput(KEY.enter);
    assert.match(text(manager.render(90)), /Ask before calling\s+asks before new numbers/);
    manager.handleInput(KEY.right);
    await flush();
    assert.equal(saved.at(-1)?.confirmCalls, "always");
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.left);
    await flush();
    assert.equal(saved.at(-1)?.maxMinutes, 5);
    assert.match(text(manager.render(90)), /Telnyx ends a call at this length\./);
  });
});
