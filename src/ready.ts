import { buildVariables, type CallBrief } from "./brief.ts";
import { startCall, type CallRecord } from "./call.ts";
import { loadApiKey, loadConfig, type CallConfig, type ConfigPaths } from "./config.ts";
import type { Target } from "./phone.ts";
import { TelnyxClient, TelnyxError } from "./telnyx.ts";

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

export async function dial(ready: Ready, target: Target, brief: CallBrief): Promise<CallRecord> {
  const { config, client } = ready;
  // Read for every call, since recording can also be turned on in the Telnyx portal.
  const assistant = await client.getAssistant(config.assistantId);
  if (!assistant) throw new Error("the voice agent no longer exists. Ask the user to run /telnyx setup.");
  const variables = buildVariables({
    ...brief,
    agentName: config.agentName,
    ownerName: config.owner.name,
    calleeName: target.name,
    calleeIsOwner: target.isOwner,
    maxMinutes: config.maxMinutes,
    recorded: assistant.recordsCalls,
  });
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
  return call;
}

/** A Telnyx failure as the pi agent should read it. Auth failures point at setup instead of the raw response. */
export function explainFailure(error: unknown, doing: string): string {
  if (error instanceof TelnyxError && (error.status === 401 || error.status === 403)) {
    return `Telnyx rejected the API key while ${doing}. Ask the user to fix TELNYX_API_KEY if it is set, or to run /telnyx setup.`;
  }
  return `Telnyx failed while ${doing}: ${(error as Error).message}`;
}
