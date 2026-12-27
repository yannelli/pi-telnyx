import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Voice } from "../src/telnyx.ts";
import { describeFilter, facetChoices, facetOf, matchesFilter } from "../src/voice-filters.ts";

const voice = (id: string, name: string, fields: Partial<Voice> = {}): Voice => ({ id, name, provider: id.split(".")[0] ?? "", ...fields });
const voices: Voice[] = [
  voice("Telnyx.Ultra.u1", "Clara", { language: "en-US", gender: "Female" }),
  voice("Telnyx.Ultra.u2", "Asher", { language: "en", gender: "male" }),
  voice("Telnyx.KokoroTTS.af_heart", "Heart", { language: "en-US", gender: "female" }),
  voice("minimax.speech-2.8-turbo.English_ReservedYoungMan", "Reserved Young Man", { language: "en", gender: "male" }),
  voice("minimax.speech-2.8-turbo.Goldie", "Goldie", { language: "es" }),
];

describe("voice filters", () => {
  it("groups languages across regions and Telnyx voices by model", () => {
    assert.deepEqual(facetChoices(voices, {}, "language"), [{ value: "English", count: 4 }, { value: "Spanish", count: 1 }]);
    assert.deepEqual(facetChoices(voices, {}, "provider").map((choice) => choice.value), ["MiniMax", "Telnyx Ultra", "Telnyx KokoroTTS"]);
  });

  it("reads an age only from whole words, or from Telnyx when it sends one", () => {
    assert.deepEqual(voices.map((item) => facetOf(item, "age")), ["not stated", "not stated", "not stated", "young", "not stated"]);
    assert.equal(facetOf(voice("a.b", "Ada", { age: "Middle-Aged" }), "age"), "middle-aged");
  });

  it("offers only values that the other filters leave", () => {
    const filter = { provider: "Telnyx Ultra", gender: "male" };
    assert.deepEqual(facetChoices(voices, filter, "gender"), [{ value: "female", count: 1 }, { value: "male", count: 1 }]);
    assert.deepEqual(voices.filter((item) => matchesFilter(item, filter)).map((item) => item.name), ["Asher"]);
    assert.equal(describeFilter({ gender: "female", age: "not stated" }), "female · age not stated");
  });
});
