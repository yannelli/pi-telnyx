import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallRecord } from "../src/call.ts";
import { clock, progressLine, reportText, summaryLine } from "../src/report.ts";

function record(overrides: Partial<CallRecord> = {}): CallRecord {
  return {
    callId: "v3:call-1",
    to: "+15551230000",
    toName: "Ada Lovelace",
    from: "+15550009999",
    questions: ["Ship on Friday?"],
    startedAt: "2026-12-27T10:00:00.000Z",
    transcript: [],
    ...overrides,
  };
}

describe("reportText", () => {
  it("lists the outcome, questions, transcript, and how to read the answers", () => {
    const text = reportText(
      record({
        outcome: "completed",
        durationSecs: 134,
        endReason: "assistant_hangup",
        conversationId: "conv-1",
        transcript: [
          { speaker: "agent", text: "Hi Ada, it's Pi. Got a minute?" },
          { speaker: "callee", text: "Sure." },
          { speaker: "agent", text: "So: ship on Friday. Right?" },
          { speaker: "callee", text: "Yes." },
        ],
      }),
      "Pi",
    );
    assert.match(text, /^Call to Ada Lovelace \(\+1 555-123-0000\): completed\. Length 2:14\. It ended because the voice agent hung up\./);
    assert.match(text, /Questions:\n1\. Ship on Friday\?/);
    assert.match(text, /Transcript:\nPi: Hi Ada, it's Pi\. Got a minute\?\nAda: Sure\./);
    assert.match(text, /The recap near the end is the most reliable/);
    assert.match(text, /Call id: v3:call-1 · conversation conv-1$/);
  });

  it("says nobody answered when the call did not connect", () => {
    const text = reportText(record({ outcome: "not_answered" }), "Pi");
    assert.match(text, /not answered: busy, no answer, or the call failed/);
    assert.match(text, /Nobody answered the questions/);
  });

  it("shows warnings", () => {
    assert.match(reportText(record({ outcome: "hung_up", warning: "The hangup request failed." }), "Pi"), /Warning: The hangup request failed\./);
  });

  it("keeps the start and the end of a very long transcript", () => {
    const transcript = Array.from({ length: 2_000 }, (_, index) => ({
      speaker: index % 2 === 0 ? ("agent" as const) : ("callee" as const),
      text: `line ${index} ${"x".repeat(40)}`,
    }));
    transcript.push({ speaker: "agent", text: "RECAP: ship on Friday." });
    const text = reportText(record({ outcome: "completed", transcript }), "Pi");
    assert.match(text, /Pi: line 0 /);
    assert.match(text, /characters of the middle of the call omitted/);
    assert.match(text, /Pi: RECAP: ship on Friday\./);
    assert.ok(text.length < 42_000);
  });
});

describe("progress and summary", () => {
  it("formats each phase", () => {
    assert.equal(progressLine({ phase: "dialing", elapsedSecs: 4, record: record() }), "Calling Ada Lovelace (+1 555-123-0000) · 0:04");
    assert.equal(
      progressLine({
        phase: "connected",
        elapsedSecs: 75,
        record: record({ transcript: [{ speaker: "callee", text: "Yes, ship it." }] }),
      }),
      'On the call with Ada Lovelace (+1 555-123-0000) · 1:15 · they said: "Yes, ship it."',
    );
    assert.match(progressLine({ phase: "ended", elapsedSecs: 90, record: record() }), /ended · collecting the transcript/);
  });

  it("summarizes for notifications", () => {
    assert.equal(summaryLine(record({ outcome: "completed", durationSecs: 61 })), "Call to Ada Lovelace: completed (1:01)");
    assert.equal(summaryLine(record({ outcome: "not_answered" })), "Call to Ada Lovelace: not answered");
  });

  it("formats a clock", () => {
    assert.equal(clock(0), "0:00");
    assert.equal(clock(59.6), "1:00");
    assert.equal(clock(3_725), "62:05");
  });
});
