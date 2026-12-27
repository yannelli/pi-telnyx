import assert from "node:assert/strict";
import { it } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import telnyx from "../src/index.ts";
import manifest from "../package.json" with { type: "json" };

it("loads only the TypeScript extension in a source install", () => {
  assert.deepEqual(manifest.pi.extensions, ["./src/index.ts"]);
  assert.equal("native" in manifest.pi, false);
  const registrations: string[] = [];
  const pi: Pick<ExtensionAPI, "registerTool" | "registerCommand" | "registerMessageRenderer" | "on"> = {
    registerTool: ({ name }) => registrations.push(name),
    registerCommand: (name) => registrations.push(name),
    registerMessageRenderer: (type) => registrations.push(type),
    on: (event: string) => {
      registrations.push(event);
      return () => {};
    },
  };
  telnyx(pi as ExtensionAPI);
  assert.deepEqual(registrations, ["phone_call", "telnyx", "telnyx-call", "session_start", "session_shutdown"]);
});
