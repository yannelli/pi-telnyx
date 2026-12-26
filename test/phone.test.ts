import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeTarget, formatNumber, parseE164, resolveTarget } from "../src/phone.ts";

const owner = { name: "Ada Lovelace", number: "+15551230000" };
const contacts = { Grace: "+15559870000", "Front desk": "+442071234567" };

describe("parseE164", () => {
  it("strips formatting", () => {
    assert.equal(parseE164(" +1 (555) 123-4567 "), "+15551234567");
    assert.equal(parseE164("+44 20.7123.4567"), "+442071234567");
  });

  it("rejects numbers without a country code or with letters", () => {
    assert.equal(parseE164("5551234567"), undefined);
    assert.equal(parseE164("+0123456789"), undefined);
    assert.equal(parseE164("+1-555-CALL-NOW"), undefined);
    assert.equal(parseE164("+911"), undefined);
  });
});

describe("formatNumber", () => {
  it("formats North American numbers and leaves others alone", () => {
    assert.equal(formatNumber("+15551234567"), "+1 555-123-4567");
    assert.equal(formatNumber("+442071234567"), "+442071234567");
  });
});

describe("resolveTarget", () => {
  it("defaults to the owner", () => {
    for (const to of [undefined, "", "me", "ME", "ada lovelace"]) {
      assert.deepEqual(resolveTarget(to, owner, contacts), {
        number: owner.number,
        name: owner.name,
        isOwner: true,
        listed: true,
      });
    }
  });

  it("finds contacts by name, case-insensitively", () => {
    assert.deepEqual(resolveTarget("front DESK", owner, contacts), {
      number: "+442071234567",
      name: "Front desk",
      isOwner: false,
      listed: true,
    });
  });

  it("marks a raw number as listed only when it is saved", () => {
    assert.deepEqual(resolveTarget("+1 555 987 0000", owner, contacts), {
      number: "+15559870000",
      name: "Grace",
      isOwner: false,
      listed: true,
    });
    assert.deepEqual(resolveTarget("+15550001111", owner, contacts), {
      number: "+15550001111",
      name: undefined,
      isOwner: false,
      listed: false,
    });
    assert.equal((resolveTarget(owner.number, owner, contacts) as { isOwner: boolean }).isOwner, true);
  });

  it("explains what is wrong", () => {
    assert.match((resolveTarget("me", {}, contacts) as { error: string }).error, /No owner number/);
    assert.match((resolveTarget("Bob", owner, contacts) as { error: string }).error, /not a saved contact/);
  });

  it("describes a target for dialogs", () => {
    assert.equal(describeTarget({ number: "+15551230000", name: "Ada", isOwner: true, listed: true }), "Ada (+1 555-123-0000)");
    assert.equal(describeTarget({ number: "+442071234567", isOwner: false, listed: false }), "+442071234567");
  });
});
