import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createVoiceAgent, setupVoices } from "../src/setup-voice.ts";
import { TelnyxClient, type Voice } from "../src/telnyx.ts";
import { mockTelnyx, type MockReply, type MockTelnyx } from "./mock-telnyx.ts";

const voices: Voice[] = [
  { id: "aws.Polly.Joanna", name: "Joanna", provider: "aws", language: "en-US" },
  { id: "Telnyx.KokoroTTS.af_heart", name: "Heart", provider: "telnyx", language: "en-US" },
  { id: "Telnyx.Ultra.u-sana", name: "Sana", provider: "telnyx", language: "ur" },
  { id: "Telnyx.Ultra.u-asher", name: "Asher", provider: "telnyx", language: "en" },
  { id: "Telnyx.Ultra.u-clara", name: "Clara", provider: "telnyx", language: "en-US" },
];

let mock: MockTelnyx | undefined;

afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

/** Answers the voice list, and each create with the reply for its voice. Returns the voices that were tried. */
async function create(list: MockReply, reply: (voice: string | undefined) => MockReply | undefined) {
  mock = await mockTelnyx((request) => {
    if (request.path === "/v2/text-to-speech/voices") return list;
    const body = request.body as { voice_settings?: { voice: string } };
    return reply(body.voice_settings?.voice) ?? { body: { id: "assistant-new", name: "pi-telnyx voice agent" } };
  });
  const client = new TelnyxClient({ apiKey: "KEY-test-1234567890", baseUrl: mock.baseUrl });
  const outcome = await createVoiceAgent(client, { agentName: "Pi" }).catch((error: Error) => error);
  const tried = mock.requests
    .filter((request) => request.method === "POST")
    .map((request) => (request.body as { voice_settings?: { voice: string } }).voice_settings?.voice);
  return { outcome, tried };
}

const notFound = (voice: string | undefined): MockReply => ({
  status: 400,
  body: { errors: [{ title: "Bad Request", detail: `Voice \`${voice}\` not found. Ensure the voice ID is valid.` }] },
});

describe("setupVoices", () => {
  it("keeps English Telnyx voices, Clara and Ultra first", () => {
    assert.deepEqual(setupVoices(voices).map((voice) => voice.name), ["Clara", "Asher", "Heart"]);
  });
});

describe("createVoiceAgent", () => {
  it("uses the voice id that Telnyx lists", async () => {
    const { outcome, tried } = await create({ body: { voices } }, () => undefined);
    assert.deepEqual(tried, ["Telnyx.Ultra.u-clara"]);
    assert.equal((outcome as { id: string }).id, "assistant-new");
  });

  it("tries the next voice when Telnyx rejects one", async () => {
    const { tried } = await create({ body: { voices } }, (voice) => (voice === "Telnyx.Ultra.u-clara" ? notFound(voice) : undefined));
    assert.deepEqual(tried, ["Telnyx.Ultra.u-clara", "Telnyx.Ultra.u-asher"]);
  });

  it("ends with the Telnyx default when every voice is rejected", async () => {
    const { outcome, tried } = await create({ body: { voices } }, (voice) => (voice ? notFound(voice) : undefined));
    assert.deepEqual(tried, ["Telnyx.Ultra.u-clara", "Telnyx.Ultra.u-asher", "Telnyx.KokoroTTS.af_heart", undefined]);
    assert.equal((outcome as { id: string }).id, "assistant-new");
  });

  it("uses the Telnyx default when the key cannot list voices", async () => {
    const { tried } = await create({ status: 403, body: { errors: [{ title: "Forbidden" }] } }, () => undefined);
    assert.deepEqual(tried, [undefined]);
  });

  it("stops on any other error", async () => {
    const reply = { status: 422, body: { errors: [{ title: "Invalid parameter", detail: "model" }] } };
    const { outcome, tried } = await create({ body: { voices } }, () => reply);
    assert.match((outcome as Error).message, /Invalid parameter: model/);
    assert.equal(tried.length, 1);
  });
});
