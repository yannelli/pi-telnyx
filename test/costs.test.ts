import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { callCost, describeCost, estimateCost, money, type CostInput } from "../src/costs.ts";
import { loadPrices } from "../src/prices.ts";
import { describeReplyTime } from "../src/reply-time.ts";
import { TelnyxClient } from "../src/telnyx.ts";
import { mockTelnyx, type MockTelnyx } from "./mock-telnyx.ts";
import { assistant } from "./ui-helpers.ts";

/** Entries copied from the public catalog on 2026-12-26. */
const CATALOG: Record<string, unknown[]> = {
  "voice-ai": [
    { name: "Call Control Features S2S Voice AI Assistant - per minute", rate: 0.005 },
    { name: "Call Control Features Voice AI Assistant - per minute", rate: 0.05 },
  ],
  "voice-api": [
    { name: "Call Control Termination Usage Cost - amount is per minute", rate: 0.002 },
    { name: "Call Control Termination AI Usage Cost - amount is per minute", rate: 0.002 },
    { name: "Call Control Features AiCoustics Noise Suppression - charge is per minute.", rate: 0.003 },
    { name: "Cost associated with recording audio during an termination call - amount is per minute", rate: 0.002 },
    { name: "Call Control Features Premium AMD", rate: 0.0065 },
    { name: "Call Control Features Minimax Text-To-Speech - per character", rate: 0.00004 },
    { name: "Call Control Features Generative Text-To-Speech - per character", rate: 0.000045 },
    { name: "Call Control Features Neural Text-To-Speech - per character", rate: 0.000024 },
    { name: "Call Control Features Minimax Text-To-Speech AI - per character", rate: 0.00003 },
  ],
  "elastic-sip-outbound": [
    { description: "Trunking Outbound Minute - United States - Alaska (Zone 3)", rate: "0.07" },
    { description: "Trunking Outbound Minute - United States 48 (Zone 1)", rate: "0.005" },
  ],
};

let mock: MockTelnyx | undefined;

afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

async function input(overrides: Partial<CostInput> = {}): Promise<CostInput> {
  mock = await mockTelnyx((request) => ({ body: { data: CATALOG[request.path.split("/").pop() ?? ""] ?? [], meta: { total_pages: 1 } } }));
  const prices = await loadPrices(new TelnyxClient({ apiKey: "test-key", baseUrl: mock.baseUrl }));
  return {
    settings: assistant().settings,
    model: { id: "zai-org/GLM-5.3-Flash" },
    tokenPrices: { prompt: 1.35, cached: 0.27, completion: 4.5 },
    prices,
    detectsVoicemail: true,
    to: "+15551230000",
    ...overrides,
  };
}

describe("estimateCost", () => {
  it("adds up Telnyx's listed prices, and matches its own model estimate", async () => {
    const estimate = estimateCost(await input());
    const model = estimate.lines.find((line) => line.label === "Model")?.amount ?? 0;
    // Telnyx's pricing page shows $0.0064 a minute for GLM 5.3 Flash.
    assert.ok(Math.abs(model - 0.0064) < 0.0003, String(model));
    assert.ok(Math.abs(estimate.perMinute - (0.05 + model + 0.002 + 0.005 + 0.003)) < 1e-9);
    assert.equal(estimate.perCall, 0.0065);
    assert.equal(describeCost(estimate, 4.2), "About $0.07 a minute · $0.34 for 5 minutes");
    assert.equal(callCost(estimate, 0.2), estimate.perCall + estimate.perMinute, "a short call is billed as a whole minute");
  });

  it("names what the total leaves out", async () => {
    const estimate = estimateCost(await input({ model: { id: "gpt", baseUrl: "https://api.openai.com/v1" }, tokenPrices: undefined, to: "+4915112345678" }));
    assert.match(describeCost(estimate, 5), /, plus the model and phone network$/);
    assert.equal(estimate.lines.find((line) => line.label === "Model")?.note, "OpenAI bills it and does not list prices");
  });

  it("adds recording and voices from other providers", async () => {
    const settings = structuredClone(assistant().settings);
    settings.voice_settings.voice = "minimax.speech-2.8-turbo.Goldie";
    settings.telephony_settings.recording_settings = { enabled: true };
    const lines = estimateCost(await input({ settings })).lines;
    assert.equal(lines.find((line) => line.label === "Voice")?.amount?.toFixed(4), "0.0150");
    assert.equal(lines.find((line) => line.label === "Recording")?.amount, 0.002);
  });

  it("prices only the voice families and numbers it knows", async () => {
    const known = await input();
    const voice = (id: string) => {
      const settings = structuredClone(known.settings);
      settings.voice_settings.voice = id;
      return estimateCost({ ...known, settings }).lines.find((line) => line.label === "Voice")?.amount?.toFixed(4);
    };
    assert.deepEqual(["aws.Polly.Generative.Lucia", "aws.Polly.Joanna-Neural", "aws.Polly.Joanna", "ElevenLabs.x.y"].map(voice), ["0.0225", "0.0120", undefined, undefined]);
    const network = (to: string) => estimateCost({ ...known, to }).lines.find((line) => line.label === "Phone network")?.amount;
    assert.deepEqual(["+13125550100", "+14165550100", "+18085550100"].map(network), [0.005, undefined, undefined]);
  });

  it("formats small amounts without rounding them to nothing", () => {
    assert.deepEqual([0, 0.0032, 0.0641, 1.5].map(money), ["$0", "$0.0032", "$0.06", "$1.50"]);
  });
});

describe("describeReplyTime", () => {
  it("prefers calls made with the current settings", () => {
    const speeds = [{ versionId: "v2", medianMs: 900, slowMs: 1500 }, { versionId: "v1", medianMs: 3000 }];
    assert.equal(describeReplyTime(speeds, "v2"), "Replies in about 0.9 s, 1.5 s at the slow end (1 call with these settings)");
    assert.match(describeReplyTime(speeds, "v3"), /about 1\.9 s.*your last 2 calls, before the latest change/);
    assert.match(describeReplyTime([], "v3"), /No calls yet/);
  });
});
