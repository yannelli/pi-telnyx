import { setAskTool } from "./ask-pi.ts";
import { ASSISTANT_NAME } from "./assistant.ts";
import { buildVariables, type CallBrief } from "./brief.ts";
import { startCall, type CallRecord } from "./call.ts";
import { loadApiKey, loadConfig, type CallConfig, type ConfigPaths } from "./config.ts";
import type { Target } from "./phone.ts";
import { record } from "./shapes.ts";
import { TelnyxClient, TelnyxError, type Assistant } from "./telnyx.ts";
import { withoutNulls } from "./voice-draft.ts";

export type ReadyConfig = CallConfig & { assistantId: string; texmlAppId: string; from: string };

export interface Ready {
  config: ReadyConfig;
  client: TelnyxClient;
}

/** Loads the config and key, or explains what /telnyx setup still has to do. */
export async function loadReady(paths: ConfigPaths): Promise<Ready | { error: string }> {
  const config = await loadConfig(paths);
  const apiKey = await loadApiKey(paths);
  const missing = [
    apiKey ? undefined : "an API key",
    config.assistantId ? undefined : "a voice agent",
    config.texmlAppId ? undefined : "a TeXML application",
    config.from ? undefined : "a caller ID number",
  ].filter((item): item is string => item !== undefined);
  if (missing.length > 0 || !apiKey) {
    return { error: `Phone calls are not set up: missing ${missing.join(", ")}. Ask the user to run /telnyx setup.` };
  }
  return {
    config: config as ReadyConfig,
    client: new TelnyxClient({ apiKey: apiKey.key, baseUrl: config.baseUrl }),
  };
}

/** The user stopped pi before the phone rang. */
export class CallCancelled extends Error {
  constructor() {
    super("The call was cancelled before dialing.");
  }
}

export interface DialOptions {
  /** False for calls that no agent is waiting on, such as the test call. */
  withPi?: boolean;
  /** Stops the call until the dial is sent, and not after. */
  signal?: AbortSignal;
}

/** Places the call. */
export async function dial(ready: Ready, target: Target, brief: CallBrief, options: DialOptions = {}): Promise<CallRecord> {
  const { withPi = true, signal } = options;
  const { config, client } = ready;
  // Read for every call, since recording can also be turned on in the Telnyx portal.
  const assistant = await client.getAssistant(config.assistantId);
  if (!assistant) throw new Error("the voice agent no longer exists. Ask the user to run /telnyx setup.");
  const warnings = await prepare(client, assistant, config);
  const canAskPi = withPi && config.askPi && warnings.ask === undefined;
  const variables = buildVariables({
    ...brief,
    agentName: config.agentName,
    ownerName: config.owner.name,
    calleeName: target.name,
    calleeIsOwner: target.isOwner,
    maxMinutes: config.maxMinutes,
    recorded: assistant.recordsCalls,
    discloseAI: config.discloseAI,
    announceRecording: config.announceRecording,
    canAskPi,
  });
  if (signal?.aborted) throw new CallCancelled();
  const call = await startCall({
    client,
    assistantId: config.assistantId,
    texmlAppId: config.texmlAppId,
    from: config.from,
    to: target.number,
    toName: target.name,
    questions: brief.questions,
    variables,
    ringSeconds: config.ringSeconds,
    maxMinutes: config.maxMinutes,
    voicemail: config.voicemail,
  });
  if (assistant.recordsCalls) call.recorded = true;
  if (canAskPi) call.asksPi = true;
  const warning = [warnings.limit, withPi ? warnings.ask : undefined].filter(Boolean).join(" ");
  if (warning) call.warning = warning;
  return call;
}

interface PrepareWarnings {
  limit?: string;
  ask?: string;
}

const DEFAULT_LIMIT_SECS = 1_800;

/** Brings the assistant in line with the settings here. A failure limits the call but does not stop it. */
async function prepare(client: TelnyxClient, assistant: Assistant, config: ReadyConfig): Promise<PrepareWarnings> {
  const warnings: PrepareWarnings = {};
  const telephony = assistant.settings.telephony_settings;
  const stored = Number(telephony.time_limit_secs ?? DEFAULT_LIMIT_SECS);
  const wanted = config.maxMinutes * 60;
  // The assistant's own limit also ends calls that pi places. On an assistant with other jobs it only ever goes up.
  if (assistant.name === ASSISTANT_NAME ? stored !== wanted : stored < wanted) {
    const telephony_settings = { ...record(withoutNulls(telephony)), time_limit_secs: wanted };
    await client.updateAssistant(assistant.id, { telephony_settings }).catch((error: unknown) => {
      if (stored < wanted) warnings.limit = `Telnyx ends this call after ${Math.round(stored / 60)} minutes: ${(error as Error).message}`;
    });
  }
  await setAskTool(client, assistant, config.askPi).catch((error: unknown) => {
    warnings.ask = `The voice agent could not ask pi questions on this call: ${(error as Error).message}`;
  });
  return warnings;
}

/** A Telnyx failure as the pi agent should read it. Auth failures point at setup instead of the raw response. */
export function explainFailure(error: unknown, doing: string): string {
  if (error instanceof TelnyxError && (error.status === 401 || error.status === 403)) {
    return `Telnyx rejected the API key while ${doing}. Ask the user to fix TELNYX_API_KEY if it is set, or to run /telnyx setup.`;
  }
  return `Telnyx failed while ${doing}: ${(error as Error).message}`;
}
