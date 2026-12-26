import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { TextField } from "../src/ui/field.ts";
import { card, elapsed, hintBar, steps, waveform, wrap } from "../src/ui/kit.ts";
import { ListView } from "../src/ui/list.ts";
import { cycle } from "../src/ui/settings.ts";
import { KEY, keys, plainTheme, text } from "./ui-helpers.ts";

describe("card", () => {
  it("draws every line at exactly the card width", () => {
    for (const width of [24, 40, 80, 92, 140]) {
      const lines = card(plainTheme, width, {
        title: "pi-telnyx · Connect Telnyx",
        right: "●●○○○ 2/5",
        body: ["short", "a line that is much longer than the narrow cards can show in one row of the terminal"],
        hints: [["enter", "check key"], ["esc", "back"]],
      });
      const expected = Math.min(width, 92);
      for (const line of lines) assert.equal(visibleWidth(line), expected, `width ${width}: ${JSON.stringify(line)}`);
    }
  });

  it("frames the title, body, and hints", () => {
    const output = text(card(plainTheme, 60, { title: "Setup", right: "1/5", body: ["Hello"], hints: [["enter", "go"]] }));
    assert.match(output, /^╭─ Setup ─+ 1\/5 ─╮/);
    assert.match(output, /│ Hello\s+│/);
    assert.match(output, /╰─ enter go ─+╯$/);
  });

  it("falls back to plain lines when there is no room for a frame", () => {
    assert.deepEqual(card(plainTheme, 8, { title: "x", body: ["abcdefghij"] }).map((line) => visibleWidth(line) <= 8), [true]);
  });
});

describe("kit helpers", () => {
  it("cycles settings values, from a value not in the list to its neighbor", () => {
    assert.equal(cycle([3, 5, 10], 10, 1), 3);
    assert.equal(cycle([3, 5, 10], 3, -1), 10);
    assert.equal(cycle([3, 5, 10, 15], 7, 1), 10);
    assert.equal(cycle([3, 5, 10, 15], 7, -1), 5);
    assert.equal(cycle([3, 5, 10, 15], 45, 1), 3);
    assert.equal(cycle(["unlisted", "always", "never"], "never", 1), "unlisted");
  });

  it("formats hints, steps, waveforms, and clocks", () => {
    assert.equal(hintBar(plainTheme, [["enter", "call"], ["esc", "cancel"]]), "enter call · esc cancel");
    assert.equal(steps(plainTheme, 2, 5), "●●○○○");
    assert.equal(visibleWidth(waveform(plainTheme, 7, 10)), 10);
    assert.notEqual(waveform(plainTheme, 1), waveform(plainTheme, 2));
    assert.equal(elapsed(75_400), "1:15");
  });

  it("wraps words to the width", () => {
    assert.deepEqual(wrap("one two three four", 9), ["one two", "three", "four"]);
    assert.deepEqual(wrap("a\n\nb", 10), ["a", "", "b"]);
  });
});

describe("TextField", () => {
  it("types, pastes, deletes, and clears", () => {
    const field = new TextField({ label: "Name" });
    for (const char of "Ad") field.handle(char);
    field.handle("\u001b[200~a Lovelace\n\u001b[201~");
    assert.equal(field.value, "Ada Lovelace");
    field.handle(KEY.backspace);
    assert.equal(field.value, "Ada Lovelac");
    field.handle(KEY.ctrlU);
    assert.equal(field.value, "");
    assert.equal(field.handle(KEY.enter), false);
  });

  it("deletes a whole emoji with one backspace", () => {
    const field = new TextField({ label: "Name", value: "Hi 👋" });
    field.handle(KEY.backspace);
    assert.equal(field.value, "Hi ");
  });

  it("masks secrets but shows the last four characters", () => {
    const field = new TextField({ label: "API key", value: "KEY0123456789abcd", secret: true });
    const output = text(field.render(plainTheme, true, 60));
    assert.match(output, /•+abcd/);
    assert.doesNotMatch(output, /KEY0123/);
  });

  it("shows the validation error or the preview", () => {
    const field = new TextField({
      label: "Phone",
      value: "555",
      validate: (value) => (value.startsWith("+") ? undefined : "Add the country code."),
      preview: (value) => `✓ ${value}`,
    });
    assert.match(text(field.render(plainTheme, true, 60)), /Phone {2}Add the country code\./);
    field.value = "+15551230000";
    assert.match(text(field.render(plainTheme, true, 60)), /Phone {2}✓ \+15551230000/);
  });
});

describe("ListView", () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({ id: `r${index}`, label: `Row ${index}` }));

  it("moves the cursor to the fallback row when its row disappears", () => {
    const list = new ListView([{ id: "hangup", label: "Hang up" }, { id: "test", label: "Call me now" }, { id: "contacts", label: "Contacts" }]);
    list.select("hangup");
    list.setRows([{ id: "test", label: "Call me now" }, { id: "contacts", label: "Contacts" }], undefined, "contacts");
    assert.equal(list.selected()?.id, "contacts");
  });

  it("draws a label with a newline on one row", () => {
    const list = new ListView([{ id: "a", label: "Line one\nline two", detail: "x\ty" }]);
    assert.deepEqual(text(list.render(plainTheme, 60)).split("\n").length, 1);
  });

  it("moves with wrap-around and selects with enter", () => {
    const list = new ListView(rows, 5);
    assert.equal(list.handle(KEY.up, keys), "move");
    assert.equal(list.selected()?.id, "r11");
    list.handle(KEY.down, keys);
    assert.equal(list.selected()?.id, "r0");
    assert.equal(list.handle(KEY.enter, keys), "select");
  });

  it("keeps the selection when rows change, and scrolls with markers", () => {
    const list = new ListView(rows, 5);
    list.select("r6");
    list.setRows([...rows].reverse());
    assert.equal(list.selected()?.id, "r6");
    const output = text(list.render(plainTheme, 40));
    assert.match(output, /↑ \d+ more/);
    assert.match(output, /↓ \d+ more/);
    assert.match(output, /▸ Row 6/);
  });
});
