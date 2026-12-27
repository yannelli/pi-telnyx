import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AssistantSettings } from "../src/telnyx.ts";
import { settingsBody, valueOf, write, type VoiceSetting } from "../src/voice-draft.ts";
import { VOICE_SETTINGS, changed, describeValue, summarize, voiceName } from "../src/voice-settings.ts";
import { assistant } from "./ui-helpers.ts";

const before = assistant().settings;
const draftOf = (settings: AssistantSettings = before) => structuredClone(settings);
const setting = (id: string): VoiceSetting => {
  const found = VOICE_SETTINGS.find((item) => item.id === id);
  assert.ok(found, id);
  return found;
};
const applies = (draft: AssistantSettings) => VOICE_SETTINGS.filter((item) => item.applies?.(draft) ?? true).map((item) => item.id);

describe("voice settings", () => {
  it("shows Telnyx's defaults for unset fields, including recording being on", () => {
    const empty: AssistantSettings = { voice_settings: {}, telephony_settings: {}, transcription: {}, interruption_settings: {} };
    assert.equal(describeValue(empty, setting("voice")), "Telnyx default");
    assert.equal(describeValue(empty, setting("recording")), "on");
    assert.equal(describeValue(empty, setting("noise")), "off");
    assert.equal(summarize(empty), "default voice · records calls");
    assert.equal(summarize(before), "Clara · noise cancelling · not recorded");
    const listed = draftOf();
    write(listed, setting("voice"), "Telnyx.Ultra.db6b0ed5-d5d3-463d-ae85-518a07d3c2b4");
    assert.equal(describeValue(listed, setting("voice")), "Telnyx Ultra voice");
    assert.equal(voiceName("minimax.speech-2.8-turbo.Goldie"), "Goldie · minimax speech-2.8-turbo");
  });

  it("offers only what the voice, engine, and recording support", () => {
    assert.ok(applies(before).includes("expressive"));
    assert.ok(!applies(before).includes("stability"));
    assert.ok(!applies(before).includes("redaction"));
    const draft = draftOf();
    write(draft, setting("voice"), "ElevenLabs.Default.abc");
    write(draft, setting("recording"), true);
    assert.ok(applies(draft).includes("stability"));
    assert.ok(applies(draft).includes("elevenKey"));
    assert.ok(!applies(draft).includes("expressive"));
    assert.ok(applies(draft).includes("redaction"));
  });

  it("drops settings the new voice does not have", () => {
    const draft = draftOf();
    write(draft, setting("speed"), 1.2);
    write(draft, setting("expressive"), true);
    write(draft, setting("voice"), "Telnyx.KokoroTTS.af_heart");
    assert.deepEqual(draft.voice_settings, { voice: "Telnyx.KokoroTTS.af_heart" });
  });

  it("matches the noise config to the engine", () => {
    const draft = draftOf();
    write(draft, setting("noise"), "deepfilternet");
    assert.deepEqual(draft.telephony_settings.noise_suppression_config, { mode: "advanced", attenuation_limit: 100 });
    write(draft, setting("noise"), "krisp");
    assert.equal(draft.telephony_settings.noise_suppression_config, undefined);
  });

  it("keeps the eager threshold at or below the turn threshold", () => {
    const draft = draftOf();
    write(draft, setting("patience"), 0.6);
    assert.deepEqual(draft.transcription.settings, { eot_threshold: 0.6, eager_eot_threshold: 0.6 });
    write(draft, setting("transcriber"), "deepgram/nova-3");
    assert.deepEqual(draft.transcription.settings, {});
  });

  it("sends changed sections whole, without nulls, and leaves the rest out", () => {
    const stored = draftOf();
    stored.telephony_settings.greeting_delay_ms = null;
    stored.telephony_settings.fallback_destination = "+15550001111";
    const draft = draftOf(stored);
    write(draft, setting("recording"), true);
    write(draft, setting("redaction"), ["pci"]);
    const body = settingsBody(stored, draft);
    assert.deepEqual(Object.keys(body), ["telephony_settings"]);
    assert.equal(body.telephony_settings?.fallback_destination, "+15550001111");
    assert.ok(!("greeting_delay_ms" in (body.telephony_settings ?? {})));
    assert.deepEqual(body.telephony_settings?.recording_settings, { enabled: true, redaction: ["pci"] });
  });

  it("counts a change only while it differs", () => {
    const draft = draftOf();
    write(draft, setting("checkIn"), 15);
    assert.deepEqual(changed(before, draft).map((item) => item.id), ["checkIn"]);
    write(draft, setting("checkIn"), 10);
    assert.deepEqual(changed(before, draft), []);
  });

  it("gives every choice a distinct label and finds its own fallback", () => {
    for (const item of VOICE_SETTINGS) {
      if (!item.choices) continue;
      assert.equal(new Set(item.choices.map((choice) => choice.label)).size, item.choices.length, item.id);
      const empty: AssistantSettings = { voice_settings: {}, telephony_settings: {}, transcription: {}, interruption_settings: {} };
      assert.notEqual(describeValue(empty, item), "custom", item.id);
      assert.deepEqual(valueOf(empty, item), item.fallback);
    }
  });
});
