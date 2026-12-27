import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assistantTemplate, hasBriefableGreeting, isBriefable, templateFields } from "../src/assistant.ts";
import type { Assistant } from "../src/telnyx.ts";
import { assistant } from "./ui-helpers.ts";

const existing: Assistant = assistant({
  name: "Front desk",
  instructions: "You answer calls for Acme.",
  greeting: "Hi, Acme here.",
  dynamicVariables: { office_hours: "9 to 5", desk: 4 },
});

describe("assistantTemplate", () => {
  it("reads the call script from dynamic variables and can hang up", () => {
    const body = assistantTemplate({ agentName: "Pi", ownerName: "Ada" });
    assert.equal(body.instructions, "{{call_instructions}}");
    assert.equal(body.greeting, "{{call_greeting}}");
    assert.deepEqual(body.enabled_features, ["telephony"]);
    assert.deepEqual((body.tools as Array<{ type: string }>).map((tool) => tool.type), ["hangup"]);
    const fallbacks = body.dynamic_variables as Record<string, string>;
    assert.match(fallbacks.call_greeting ?? "", /AI assistant for Ada/);
    assert.match(fallbacks.call_instructions ?? "", /cannot take calls, requests, or messages/);
  });

  it("turns recording off, which Telnyx leaves on by default", () => {
    const telephony = assistantTemplate({ agentName: "Pi" }).telephony_settings as Record<string, unknown>;
    assert.deepEqual(telephony.recording_settings, { enabled: false });
    assert.equal(telephony.noise_suppression, "aicoustics");
  });
});

describe("templateFields", () => {
  it("keeps the assistant's own variables and adds the fallbacks", () => {
    const fields = templateFields(existing, { agentName: "Pi", ownerName: "Ada" });
    assert.equal(fields.instructions, "{{call_instructions}}");
    assert.equal(fields.greeting, "{{call_greeting}}");
    assert.equal(fields.tools, undefined);
    const variables = fields.dynamic_variables as Record<string, string>;
    assert.equal(variables.office_hours, "9 to 5");
    assert.ok(variables.call_instructions);
    assert.ok(variables.call_greeting);
  });
});

describe("isBriefable", () => {
  it("checks the instructions and the greeting separately", () => {
    assert.equal(isBriefable(existing), false);
    const briefable = { ...existing, instructions: "{{call_instructions}}", greeting: "{{call_greeting}}" };
    assert.equal(isBriefable(briefable), true);
    assert.equal(hasBriefableGreeting(briefable), true);
    assert.equal(hasBriefableGreeting({ ...briefable, greeting: undefined }), false);
  });
});
