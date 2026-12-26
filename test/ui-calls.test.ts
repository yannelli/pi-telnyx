import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { CallRecord } from "../src/call.ts";
import { CallConfirm, type ConfirmChoice } from "../src/ui/confirm.ts";
import { LiveCalls, liveLines, liveStatus } from "../src/ui/live.ts";
import { callHeader, progressText, resultText } from "../src/ui/render.ts";
import { KEY, keys, plainTheme, text, type } from "./ui-helpers.ts";

const brief = {
  purpose: "the staging database",
  tldr: "We need to reset staging tonight to test the migration.",
  questions: ["Can staging be reset tonight?", "Who should be told?"],
};

function confirm(listed: boolean): { card: CallConfirm; choices: ConfirmChoice[] } {
  const choices: ConfirmChoice[] = [];
  const card = new CallConfirm(
    { target: { number: "+15559870000", name: "Grace", isOwner: false, listed }, brief, contacts: { Lin: "+442071234567" } },
    plainTheme,
    keys,
    (choice) => choices.push(choice),
  );
  return { card, choices };
}

describe("CallConfirm", () => {
  it("shows who, why, the TLDR, and the questions", () => {
    const output = text(confirm(false).card.render(80));
    assert.match(output, /Call Grace \(\+1 555-987-0000\)\?/);
    assert.match(output, /not in contacts/);
    assert.match(output, /About {3}the staging database/);
    assert.match(output, /TLDR {4}We need to reset staging tonight/);
    assert.match(output, /Ask {5}1\. Can staging be reset tonight\?/);
    assert.match(output, /2\. Who should be told\?/);
    assert.match(output, /enter call · s call and save contact · esc don't call/);
  });

  it("calls on enter and cancels on escape", () => {
    const first = confirm(false);
    first.card.handleInput(KEY.enter);
    assert.deepEqual(first.choices, [{ kind: "call" }]);
    const second = confirm(false);
    second.card.handleInput(KEY.escape);
    assert.deepEqual(second.choices, [{ kind: "cancel" }]);
  });

  it("saves the number as a contact before calling", () => {
    const { card, choices } = confirm(false);
    card.handleInput("s");
    assert.match(text(card.render(80)), /Save as/);
    card.handleInput(KEY.enter);
    assert.deepEqual(choices, [{ kind: "save", name: "Grace" }]);
  });

  it("refuses a contact name that is taken", () => {
    const { card, choices } = confirm(false);
    card.handleInput("s");
    card.handleInput(KEY.ctrlU);
    type(card, "lin");
    card.handleInput(KEY.enter);
    assert.deepEqual(choices, []);
    assert.match(text(card.render(80)), /Lin is already a contact\./);
  });

  it("offers no save for numbers already listed", () => {
    const { card, choices } = confirm(true);
    assert.doesNotMatch(text(card.render(80)), /save contact/);
    card.handleInput("s");
    card.handleInput(KEY.enter);
    assert.deepEqual(choices, [{ kind: "call" }]);
  });
});

describe("LiveCalls", () => {
  it("notifies on start, change, and end, but not on an unchanged poll", () => {
    const calls = new LiveCalls();
    let events = 0;
    calls.subscribe(() => events++);
    calls.start({ callId: "c1", who: "Ada", purpose: "release", startedAt: 0, phase: "dialing", background: false });
    calls.progress("c1", "dialing", undefined);
    calls.progress("c1", "connected", { speaker: "callee", text: "Hi" });
    calls.end("c1");
    assert.equal(events, 3);
    assert.equal(calls.size, 0);
  });

  it("draws a live line and a stop hint that fit the width", () => {
    const call = {
      callId: "c1",
      who: "Ada",
      purpose: "the Friday release",
      startedAt: 0,
      phase: "connected" as const,
      lastLine: { speaker: "callee" as const, text: "Yes, ship it." },
      background: false,
    };
    for (const width of [30, 60, 100]) {
      const lines = liveLines(plainTheme, [call], 3, 72_000, width);
      for (const line of lines) assert.ok(visibleWidth(line) <= width);
    }
    const output = text(liveLines(plainTheme, [call], 3, 72_000, 100));
    assert.match(output, /● LIVE 1:12 {2}Ada · the Friday release/);
    assert.match(output, /they said "Yes, ship it\."\s+esc hangs up/);
    assert.match(text(liveLines(plainTheme, [{ ...call, background: true }], 3, 72_000, 100)), /\/telnyx hangup/);
    const long = { ...call, background: true, lastLine: { speaker: "agent" as const, text: "word ".repeat(60) } };
    for (const width of [40, 100]) {
      const quote = text(liveLines(plainTheme, [long], 3, 72_000, width)).split("\n")[1] ?? "";
      assert.match(quote, /…\s+\/telnyx hangup$/, "a long quote keeps the stop hint");
      assert.ok(visibleWidth(quote) <= width);
    }
    assert.equal(liveStatus([call], 72_000), "● Live 1:12 Ada");
    assert.equal(liveStatus([], 0), undefined);
  });
});

const record: CallRecord = {
  callId: "v3:call-1",
  to: "+15551230000",
  toName: "Ada Lovelace",
  from: "+13125550100",
  questions: ["Ship on Friday?"],
  startedAt: "2026-12-26T14:02:00.000Z",
  outcome: "completed",
  durationSecs: 134,
  endReason: "assistant_hangup",
  transcript: [
    { speaker: "agent", text: "Hi Ada, it's Pi. Got a minute?" },
    { speaker: "callee", text: "Sure." },
    { speaker: "agent", text: "Ship on Friday?" },
    { speaker: "callee", text: "Yes." },
    { speaker: "agent", text: "So: ship Friday. Right?" },
    { speaker: "callee", text: "Right. Bye." },
  ],
};

describe("tool rendering", () => {
  it("summarizes the call in the header", () => {
    assert.equal(
      text([callHeader(plainTheme, { to: "Grace", purpose: "staging", questions: ["a", "b"], background: true })]),
      "phone_call → Grace · staging · 2 questions · in the background",
    );
    assert.equal(text([callHeader(plainTheme, {})]), "phone_call → me");
  });

  it("shows each phase while the call runs", () => {
    assert.match(progressText(plainTheme, { record: { ...record, outcome: undefined, transcript: [] }, phase: "dialing", elapsedSecs: 4 }), /◌ Calling 0:04 Ada Lovelace ringing…/);
    assert.match(progressText(plainTheme, { record, phase: "connected", elapsedSecs: 75 }), /● Live 1:15 Ada Lovelace they said "Right\. Bye\."/);
  });

  it("shows the recap collapsed and everything expanded", () => {
    const collapsed = resultText(plainTheme, { record, agentName: "Pi" }, false, "ctrl+o for the full transcript");
    assert.match(collapsed, /^✓ Call completed · 2:14 · the voice agent hung up/);
    assert.match(collapsed, /… 2 earlier lines/);
    assert.match(collapsed, /Pi: So: ship Friday\. Right\?\nAda: Right\. Bye\./);
    assert.doesNotMatch(collapsed, /Got a minute/);
    assert.match(collapsed, /ctrl\+o for the full transcript$/);

    const expanded = resultText(plainTheme, { record, agentName: "Pi" }, true, "");
    assert.match(expanded, /Questions\n1\. Ship on Friday\?/);
    assert.match(expanded, /Pi: Hi Ada, it's Pi\. Got a minute\?/);
  });

  it("explains declined and background calls", () => {
    assert.equal(resultText(plainTheme, { declined: true }, false, ""), "Not called. You declined.");
    const pending = resultText(plainTheme, { record: { ...record, outcome: undefined }, background: true }, false, "");
    assert.match(pending, /Calling Ada Lovelace in the background\. The transcript arrives as a message\./);
  });
});
