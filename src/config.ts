import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseE164, type Owner } from "./phone.ts";

export type ConfirmPolicy = "always" | "unlisted" | "never";

export interface GreetingSettings {
  discloseAI: boolean;
  announceRecording: boolean;
}

export interface CallConfig extends GreetingSettings {
  assistantId?: string;
  texmlAppId?: string;
  /** Caller ID: a Telnyx number assigned to the assistant's TeXML application. */
  from?: string;
  /** The name the voice agent gives itself on the call. */
  agentName: string;
  owner: Owner;
  contacts: Record<string, string>;
  confirmCalls: ConfirmPolicy;
  maxMinutes: number;
  ringSeconds: number;
  /** Detect answering machines and leave a short message. */
  voicemail: boolean;
  /** Keep recent calls and their transcripts in the state file for /telnyx. */
  keepHistory: boolean;
  /** People who call the number hear whose assistant it is. */
  sayOwner: boolean;
  /** The voice agent can ask pi questions during a call. */
  askPi: boolean;
  baseUrl: string;
}

export interface ConfigPaths {
  config: string;
  keys: string;
  state: string;
}

export interface ApiKey {
  key: string;
  source: "env" | "file";
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export const DEFAULT_BASE_URL = "https://api.telnyx.com/v2";

export function defaultConfig(): CallConfig {
  return {
    agentName: "Pi",
    owner: {},
    contacts: {},
    confirmCalls: "unlisted",
    maxMinutes: 10,
    ringSeconds: 30,
    voicemail: true,
    keepHistory: true,
    sayOwner: false,
    askPi: false,
    discloseAI: true,
    announceRecording: true,
    baseUrl: DEFAULT_BASE_URL,
  };
}

export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  if (!configured) return join(homedir(), ".pi", "agent");
  if (configured === "~") return homedir();
  if (configured.startsWith("~/")) return join(homedir(), configured.slice(2));
  return configured;
}

export function configPaths(dir: string = agentDir()): ConfigPaths {
  return {
    config: join(dir, "ext", "telnyx.json"),
    keys: join(dir, "ext", "telnyx", "keys.json"),
    state: join(dir, "ext", "telnyx", "state.json"),
  };
}

export async function loadConfig(paths: ConfigPaths): Promise<CallConfig> {
  const raw = await readJson(paths.config);
  if (raw === undefined) return defaultConfig();
  return parseConfig(raw, paths.config);
}

export async function saveConfig(paths: ConfigPaths, config: CallConfig): Promise<void> {
  await writePrivateJson(paths.config, config);
}

/** TELNYX_API_KEY wins over the key file, so a shell can override the saved key. */
export async function loadApiKey(paths: ConfigPaths, env: NodeJS.ProcessEnv = process.env): Promise<ApiKey | undefined> {
  const fromEnv = env.TELNYX_API_KEY?.trim();
  if (fromEnv) return { key: fromEnv, source: "env" };
  const raw = await readJson(paths.keys);
  if (raw === undefined) return undefined;
  if (!isRecord(raw) || typeof raw.apiKey !== "string" || raw.apiKey.trim() === "") {
    throw new ConfigError(`${paths.keys} must be {"apiKey": "KEY..."}.`);
  }
  return { key: raw.apiKey.trim(), source: "file" };
}

export async function saveApiKey(paths: ConfigPaths, key: string): Promise<void> {
  await writePrivateJson(paths.keys, { apiKey: key.trim() });
}

export function parseConfig(raw: unknown, source: string): CallConfig {
  if (!isRecord(raw)) throw new ConfigError(`${source} must hold a JSON object.`);
  const config = defaultConfig();
  const fail = (field: string, expected: string): never => {
    throw new ConfigError(`${source}: "${field}" must be ${expected}.`);
  };

  for (const field of ["assistantId", "texmlAppId", "agentName"] as const) {
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") fail(field, "a non-empty string");
    config[field] = (value as string).trim();
  }

  if (raw.from !== undefined) {
    config.from = (typeof raw.from === "string" && parseE164(raw.from)) || fail("from", "an E.164 number");
  }

  if (raw.owner !== undefined) {
    if (!isRecord(raw.owner)) fail("owner", 'an object such as {"name": "Ada", "number": "+15551234567"}');
    const owner = raw.owner as Record<string, unknown>;
    if (owner.name !== undefined) {
      if (typeof owner.name !== "string") fail("owner.name", "a string");
      const name = (owner.name as string).trim();
      if (name) config.owner.name = name;
    }
    if (owner.number !== undefined) {
      config.owner.number =
        (typeof owner.number === "string" && parseE164(owner.number)) || fail("owner.number", "an E.164 number");
    }
  }

  if (raw.contacts !== undefined) {
    if (!isRecord(raw.contacts)) fail("contacts", 'an object of names to E.164 numbers');
    for (const [name, number] of Object.entries(raw.contacts as Record<string, unknown>)) {
      const parsed = typeof number === "string" ? parseE164(number) : undefined;
      if (!name.trim() || !parsed) fail(`contacts.${name}`, "an E.164 number");
      config.contacts[name.trim()] = parsed as string;
    }
  }

  if (raw.confirmCalls !== undefined) {
    if (raw.confirmCalls !== "always" && raw.confirmCalls !== "unlisted" && raw.confirmCalls !== "never") {
      fail("confirmCalls", '"always", "unlisted", or "never"');
    }
    config.confirmCalls = raw.confirmCalls as ConfirmPolicy;
  }

  config.maxMinutes = readInteger(raw.maxMinutes, config.maxMinutes, 1, 240) ?? fail("maxMinutes", "a whole number from 1 to 240");
  config.ringSeconds = readInteger(raw.ringSeconds, config.ringSeconds, 5, 120) ?? fail("ringSeconds", "a whole number from 5 to 120");

  for (const field of ["voicemail", "keepHistory", "sayOwner", "askPi", "discloseAI", "announceRecording"] as const) {
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== "boolean") fail(field, "true or false");
    config[field] = value as boolean;
  }

  if (raw.baseUrl !== undefined) {
    if (typeof raw.baseUrl !== "string" || !isAllowedBaseUrl(raw.baseUrl)) {
      fail("baseUrl", "an https URL, or http on localhost");
    }
    config.baseUrl = (raw.baseUrl as string).replace(/\/+$/, "");
  }

  return config;
}

/** The API key travels in every request, so plain HTTP is allowed only for a local mock server. */
export function isAllowedBaseUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

function readInteger(value: unknown, fallback: number, min: number, max: number): number | undefined {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
}

export async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
}

/** Writes in flight per path. Rapid saves, such as arrow keys in Settings, land in order. */
const writes = new Map<string, Promise<unknown>>();

/** Writes JSON readable only by the owner, through a temp file so a crash never leaves half a file. */
export function writePrivateJson(path: string, value: unknown): Promise<void> {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  const previous = writes.get(path) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temp, text, { mode: 0o600 });
    await chmod(temp, 0o600);
    await rename(temp, path);
  });
  writes.set(path, next);
  void next.finally(() => {
    if (writes.get(path) === next) writes.delete(path);
  }).catch(() => undefined);
  return next;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
