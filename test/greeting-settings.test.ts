import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { telnyxCommand } from "../src/command.ts";
import { configPaths, defaultConfig, loadConfig, saveApiKey, saveConfig } from "../src/config.ts";
import { Runtime } from "../src/runtime.ts";
import type { Manager, ManagerAction } from "../src/ui/manager.ts";
import { mockTelnyx } from "./mock-telnyx.ts";
import { KEY, keys, plainTheme, renderer } from "./ui-helpers.ts";

for (const rejects of [false, true]) {
  it(rejects ? "reports a failed incoming update but saves outgoing preferences" : "updates only the stored greeting once when both notices change", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pi-greeting-"));
    const paths = configPaths(dir);
    const previousKey = process.env.TELNYX_API_KEY;
    delete process.env.TELNYX_API_KEY;
    t.after(() => { if (previousKey !== undefined) process.env.TELNYX_API_KEY = previousKey; });
    const assistant = {
      id: "a1", greeting: "{{call_greeting}}", instructions: "{{call_instructions}}",
      dynamic_variables: { office: "9 to 5", call_instructions: "Keep this.", call_greeting: "Hi, this is Pi, an AI assistant. This call is recorded." },
    };
    const mock = await mockTelnyx(({ method, path, body }) => {
      if (path !== "/v2/ai/assistants/a1") return undefined;
      if (method === "POST" && rejects) return { status: 422, body: {} };
      return { body: Object.assign(assistant, body) };
    });
    t.after(async () => {
      await mock.close();
      await rm(dir, { recursive: true, force: true });
    });
    await saveConfig(paths, { ...defaultConfig(), assistantId: "a1", owner: { name: "Ada" }, baseUrl: mock.baseUrl });
    await saveApiKey(paths, "test-key");
    const notices: string[] = [];
    const ctx = {
      mode: "tui", hasUI: true,
      ui: {
        notify(message: string) { notices.push(message); },
        custom(factory: (tui: typeof renderer, theme: typeof plainTheme, bindings: typeof keys, done: (action: ManagerAction) => void) => Manager) {
          return new Promise<ManagerAction>((resolve) => {
            const manager = factory(renderer, plainTheme, keys, resolve);
            for (const key of [KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter, KEY.down, KEY.enter, KEY.escape, KEY.escape]) {
              manager.render(80);
              manager.handleInput(key);
            }
          });
        },
      },
    } as unknown as ExtensionCommandContext;
    const command = telnyxCommand({ exec: async () => assert.fail("Unexpected command") }, new Runtime(paths), async () => {});
    await command.handler("settings", ctx);
    const saved = await loadConfig(paths);
    assert.equal(saved.discloseAI, false);
    assert.equal(saved.announceRecording, false);
    assert.deepEqual(mock.requests.filter((request) => request.method === "POST").map((request) => request.body), [{
      dynamic_variables: { office: "9 to 5", call_instructions: "Keep this.", call_greeting: "Hi, this is Pi. This line only makes outgoing calls." },
    }]);
    if (rejects) assert.match(notices.join(" "), /Saved locally\. Incoming greeting not updated/);
    else assert.deepEqual(notices, []);
  });
}
