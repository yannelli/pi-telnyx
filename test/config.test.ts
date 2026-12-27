import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  ConfigError,
  agentDir,
  configPaths,
  defaultConfig,
  isAllowedBaseUrl,
  loadApiKey,
  loadConfig,
  parseConfig,
  saveApiKey,
  saveConfig,
  type ConfigPaths,
} from "../src/config.ts";

let dir: string;
let paths: ConfigPaths;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "pi-telnyx-"));
  paths = configPaths(dir);
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("config files", () => {
  it("uses defaults when there is no file", async () => {
    assert.deepEqual(await loadConfig(configPaths(join(dir, "missing"))), defaultConfig());
  });

  it("keeps both notices on for older configs and requires boolean values", () => {
    const config = parseConfig({ agentName: "Pi" }, "settings");
    for (const key of ["discloseAI", "announceRecording"] as const) {
      assert.equal(config[key], true);
      assert.throws(() => parseConfig({ [key]: "false" }, "settings"), /must be true or false/);
    }
  });

  it("round-trips a saved config", async () => {
    const config = {
      ...defaultConfig(),
      assistantId: "assistant-1",
      texmlAppId: "app-1",
      from: "+15550009999",
      owner: { name: "Ada", number: "+15551230000" },
      contacts: { Grace: "+15559870000" },
      confirmCalls: "always" as const,
      discloseAI: false,
      announceRecording: false,
    };
    await saveConfig(paths, config);
    assert.deepEqual(await loadConfig(paths), config);
  });

  it("rejects invalid JSON and invalid fields with the file path", async () => {
    await mkdir(dirname(paths.config), { recursive: true });
    await writeFile(paths.config, "{ nope");
    await assert.rejects(loadConfig(paths), (error: unknown) => error instanceof ConfigError && error.message.includes(paths.config));

    await writeFile(paths.config, JSON.stringify({ contacts: { Grace: "555-987-0000" } }));
    await assert.rejects(loadConfig(paths), /"contacts\.Grace" must be an E\.164 number/);

    await writeFile(paths.config, JSON.stringify({ maxMinutes: 0 }));
    await assert.rejects(loadConfig(paths), /"maxMinutes" must be a whole number from 1 to 240/);

    await writeFile(paths.config, JSON.stringify({ baseUrl: "http://api.example.com/v2" }));
    await assert.rejects(loadConfig(paths), /"baseUrl" must be an https URL/);
  });

  it("stores the API key with owner-only permissions, and the environment wins", async () => {
    await saveApiKey(paths, "  KEY-saved  ");
    assert.deepEqual(await loadApiKey(paths, {}), { key: "KEY-saved", source: "file" });
    assert.deepEqual(await loadApiKey(paths, { TELNYX_API_KEY: "KEY-env" }), { key: "KEY-env", source: "env" });
    if (process.platform !== "win32") {
      assert.equal((await stat(paths.keys)).mode & 0o777, 0o600);
    }
  });
});

describe("paths and URLs", () => {
  it("follows PI_CODING_AGENT_DIR", () => {
    assert.equal(agentDir({ PI_CODING_AGENT_DIR: "/tmp/agent" }), "/tmp/agent");
    assert.match(agentDir({}), /\.pi[\\/]agent$/);
    assert.match(configPaths("/a").config, /[\\/]a[\\/]ext[\\/]telnyx\.json$/);
  });

  it("allows plain HTTP only on localhost", () => {
    assert.equal(isAllowedBaseUrl("https://api.telnyx.com/v2"), true);
    assert.equal(isAllowedBaseUrl("https://api-sandbox.telnyx.com/v2"), true);
    assert.equal(isAllowedBaseUrl("http://127.0.0.1:9000/v2"), true);
    assert.equal(isAllowedBaseUrl("http://api.telnyx.com/v2"), false);
    assert.equal(isAllowedBaseUrl("not a url"), false);
  });
});
