import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultConfig, type CallConfig } from "../src/config.ts";
import type { CallEntry } from "../src/store.ts";
import type { Assistant, AssistantSettings, Voice } from "../src/telnyx.ts";
import { Manager, type InitialScreen, type ManagerAction } from "../src/ui/manager.ts";
import type { VoiceService } from "../src/voice-service.ts";
import { KEY, assistant, flush, keys, plainTheme, renderer, text, type, widest } from "./ui-helpers.ts";

const voices: Voice[] = [
  { id: "aws.Polly.Generative.Lucia", name: "Lucia", provider: "aws", language: "es-ES", gender: "Female" },
  { id: "Telnyx.KokoroTTS.am_adam", name: "Adam", provider: "telnyx", language: "en-US", gender: "Male" },
  { id: "Telnyx.Ultra.Clara", name: "Clara", provider: "telnyx", language: "en-US", accent: "American", gender: "Female" },
  { id: "Telnyx.Ultra.Asher", name: "Asher", provider: "telnyx", language: "en", gender: "Male" },
];

interface Harness {
  manager: Manager;
  actions: ManagerAction[];
  saves: AssistantSettings[];
  played: string[];
  deleted: string[];
  screen: () => string;
}

function open(options: { agent?: Assistant; screen?: InitialScreen; service?: Partial<VoiceService>; calls?: CallEntry[] } = {}): Harness {
  const config: CallConfig = { ...defaultConfig(), assistantId: "assistant-1", texmlAppId: "app-1", from: "+13125550100", owner: { name: "Ada", number: "+15551230000" } };
  const agent = options.agent ?? assistant();
  const saves: AssistantSettings[] = [];
  const played: string[] = [];
  const deleted: string[] = [];
  const service: VoiceService = {
    load: async () => agent,
    save: async (stored, draft) => {
      saves.push(structuredClone(draft));
      return { ...stored, settings: structuredClone(draft) };
    },
    voices: async () => voices,
    playSample: async (voice) => void played.push(voice),
    playRecording: async (callId) => played.push(callId) > 0,
    deleteRecording: async (callId) => deleted.push(callId) > 0,
    ...options.service,
  };
  const actions: ManagerAction[] = [];
  const manager = new Manager(
    {
      config,
      keySource: "file",
      calls: options.calls ?? [],
      live: () => [],
      saveConfig: async () => {},
      clearHistory: async () => {},
      verify: async () => ({ assistant: agent }),
      voice: service,
      models: undefined,
      incoming: undefined,
      costs: undefined,
    },
    renderer,
    plainTheme,
    keys,
    (action) => actions.push(action),
    options.screen,
  );
  return { manager, actions, saves, played, deleted, screen: () => text(manager.render(90)) };
}

describe("Voice and sound", () => {
  it("sums up the voice agent on the first screen", async () => {
    const { manager, screen } = open();
    await flush();
    assert.match(screen(), /Voice and sound\s+Clara · noise cancelling · not recorded/);
    manager.dispose();
  });

  it("groups the settings and explains the selected one", async () => {
    const { manager, screen } = open({ screen: "voice" });
    assert.match(screen(), /Reading the settings from Telnyx/);
    await flush();
    assert.match(screen(), /Voice\s*│\n.*▸ Voice\s+Clara · Telnyx Ultra/);
    assert.match(screen(), /Sound/);
    assert.match(screen(), /Who people hear/);
    assert.ok(widest(manager.render(60)) <= 60);
    manager.dispose();
  });

  it("collects changes and saves them once", async () => {
    const { manager, saves, screen } = open({ screen: "voice" });
    await flush();
    screen();
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.right);
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.right);
    assert.match(screen(), /● 2 unsaved/);
    assert.match(screen(), /Speed\s+1.1×\s+●/);
    assert.equal(saves.length, 0);
    manager.handleInput("s");
    await flush();
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0]?.voice_settings, { voice: "Telnyx.Ultra.Clara", voice_speed: 1.1, expressive_mode: true });
    assert.match(screen(), /Saved to Telnyx/);
    assert.doesNotMatch(screen(), /unsaved/);
    manager.dispose();
  });

  it("asks before dropping changes, and can save on the way out", async () => {
    const { manager, saves, screen } = open({ screen: "voice" });
    await flush();
    screen();
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.left);
    manager.handleInput(KEY.escape);
    assert.match(screen(), /Save these changes to Telnyx\?/);
    assert.match(screen(), /Speed: normal → 0.9×/);
    manager.handleInput(KEY.escape);
    assert.match(screen(), /● 1 unsaved/);
    manager.handleInput(KEY.escape);
    manager.handleInput(KEY.enter);
    await flush();
    assert.equal(saves.length, 1);
    assert.match(screen(), /Call me now/);
    manager.dispose();
  });

  it("keeps the changes when Telnyx rejects them", async () => {
    const { manager, screen } = open({ screen: "voice", service: { save: async () => Promise.reject(new Error("Telnyx 422: voice_speed")) } });
    await flush();
    screen();
    manager.handleInput(KEY.down);
    manager.handleInput(KEY.right);
    manager.handleInput("s");
    await flush();
    assert.match(screen(), /Not saved: Telnyx 422: voice_speed/);
    assert.match(screen(), /● 1 unsaved/);
    manager.dispose();
  });

  it("warns when the voice agent also serves other calls", async () => {
    const { manager, screen } = open({ screen: "voice", agent: assistant({ name: "Front desk" }) });
    await flush();
    assert.match(screen(), /These also apply to other calls "Front desk" takes/);
    manager.dispose();
  });

  it("offers a retry when the settings cannot be read", async () => {
    let tries = 0;
    const load = async () => (++tries === 1 ? Promise.reject(new Error("Could not reach Telnyx")) : assistant());
    const { manager, screen } = open({ screen: "voice", service: { load } });
    await flush();
    assert.match(screen(), /Could not reach Telnyx/);
    manager.handleInput(KEY.enter);
    await flush();
    assert.match(screen(), /▸ Voice/);
    manager.dispose();
  });
});

describe("Voice picker", () => {
  it("searches, plays a sample, and picks a voice", async () => {
    const { manager, played, screen } = open({ screen: "voice" });
    await flush();
    screen();
    manager.handleInput(KEY.enter);
    await flush();
    assert.match(screen(), /▸ Clara\s+Telnyx Ultra · American · en-US · female\s+in use/);
    assert.ok(screen().indexOf("Asher") < screen().indexOf("Adam"), "Ultra voices come first");
    type(manager, "ultra male");
    assert.match(screen(), /1 of 4/);
    assert.match(screen(), /▸ Asher/);
    manager.handleInput(KEY.tab);
    await flush();
    assert.deepEqual(played, ["Telnyx.Ultra.Asher"]);
    manager.handleInput(KEY.enter);
    assert.match(screen(), /▸ Voice\s+Asher · Telnyx Ultra\s+●/);
    manager.dispose();
  });

  it("stops the sample when the picker closes", async () => {
    let stopped = false;
    const playSample: VoiceService["playSample"] = (_voice, signal) =>
      new Promise((resolve) => signal.addEventListener("abort", () => ((stopped = true), resolve())));
    const { manager, screen } = open({ screen: "voice", service: { playSample } });
    await flush();
    screen();
    manager.handleInput(KEY.enter);
    await flush();
    manager.handleInput(KEY.tab);
    assert.match(screen(), /tab stop/);
    manager.handleInput(KEY.escape);
    assert.equal(stopped, true);
    manager.dispose();
  });
});

describe("Recordings in Recent calls", () => {
  const entry = (recorded?: true): CallEntry => ({
    purpose: "the Friday release",
    record: { callId: "v3:call-1", to: "+15551230000", from: "+13125550100", questions: [], startedAt: "2026-12-26T14:02:00.000Z", outcome: "completed", transcript: [], recorded },
  });

  it("plays a recording and deletes it on the second press", async () => {
    const { manager, played, deleted, screen } = open({ screen: "history", calls: [entry(true)] });
    screen();
    manager.handleInput(KEY.enter);
    assert.match(screen(), /p play recording · x delete recording/);
    manager.handleInput("p");
    await flush();
    assert.deepEqual(played, ["v3:call-1"]);
    manager.handleInput("x");
    assert.deepEqual(deleted, []);
    manager.handleInput("x");
    await flush();
    assert.deepEqual(deleted, ["v3:call-1"]);
    assert.match(screen(), /Deleted the recording/);
    manager.dispose();
  });

  it("disarms deletion when playing the recording or moving through the transcript", () => {
    const { manager, played, deleted, screen } = open({ screen: "history", calls: [entry(true)] });
    manager.handleInput(KEY.enter);
    manager.handleInput("x");
    assert.match(screen(), /Press x again/);
    for (const key of ["p", KEY.down]) {
      manager.handleInput(key);
      assert.doesNotMatch(screen(), /Press x again/);
      manager.handleInput("x");
      assert.deepEqual(deleted, []);
      assert.match(screen(), /Press x again/);
    }
    assert.deepEqual(played, ["v3:call-1"]);
    manager.handleInput(KEY.escape);
    assert.doesNotMatch(screen(), /Press x again/);
    manager.dispose();
  });

  it("requires fresh confirmation after the recording warning expires", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { manager, deleted, screen } = open({ screen: "history", calls: [entry(true)] });
    manager.handleInput(KEY.enter);
    manager.handleInput("x");
    assert.match(screen(), /Press x again/);
    t.mock.timers.tick(3500);
    assert.doesNotMatch(screen(), /Press x again/);
    manager.handleInput("x");
    assert.deepEqual(deleted, []);
    assert.match(screen(), /Press x again/);
    manager.handleInput("x");
    assert.deepEqual(deleted, ["v3:call-1"]);
    assert.doesNotMatch(screen(), /Press x again/);
    manager.dispose();
  });

  it("offers nothing for a call that was not recorded", () => {
    const { manager, played, screen } = open({ screen: "history", calls: [entry()] });
    manager.handleInput(KEY.enter);
    assert.doesNotMatch(screen(), /recording/);
    manager.handleInput("p");
    assert.deepEqual(played, []);
    manager.dispose();
  });
});
