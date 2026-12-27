import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { loadApiKey, loadConfig, type ApiKey, type CallConfig, type ConfigPaths } from "./config.ts";
import { formatNumber, parseE164 } from "./phone.ts";
import {
  API_KEYS_URL,
  BUY_NUMBER_URL,
  planTasks,
  readiness,
  telnyxSetupService,
  type AgentChoice,
  type SetupPlan,
} from "./setup-core.ts";
import { TelnyxClient, TelnyxError, type Assistant } from "./telnyx.ts";
import { summarize } from "./voice-settings.ts";

const CREATE = "Create a new voice agent (recommended)";

/** `/telnyx setup` with plain dialogs, for RPC clients that cannot show the TUI wizard. */
export async function runDialogSetup(ctx: ExtensionCommandContext, paths: ConfigPaths): Promise<CallConfig | undefined> {
  if (!ctx.hasUI) throw new Error(`/telnyx setup needs a UI. Edit ${paths.config} instead.`);
  const config = await loadConfig(paths);
  const stored = await loadApiKey(paths);
  let apiKey: ApiKey;
  if (stored?.source === "env") {
    apiKey = stored;
    ctx.ui.notify("Using TELNYX_API_KEY from the environment.", "info");
  } else if (stored && !(await ctx.ui.confirm("Replace the saved Telnyx API key?", "Choose No to keep it."))) {
    apiKey = stored;
  } else {
    const key = (await ctx.ui.input(`Telnyx API key (${API_KEYS_URL})`, "KEY0123…"))?.trim();
    if (!key) return undefined;
    apiKey = { key, source: "file" };
  }

  const service = telnyxSetupService(paths, config.baseUrl);
  const choices = await service.connect(apiKey.key);

  const name = await ask(ctx, "Your first name", config.owner.name);
  if (!name) return undefined;
  const phone = await ask(ctx, "Your phone number, with country code", config.owner.number && formatNumber(config.owner.number));
  if (!phone) return undefined;
  const ownerNumber = parseE164(phone);
  if (!ownerNumber) throw new Error(`"${phone}" is not a phone number with a country code, such as +1 555 123 4567.`);
  const agentName = await ask(ctx, "The voice agent's name", config.agentName);
  if (!agentName) return undefined;

  const agentLabels = new Map<string, AgentChoice>([[CREATE, { kind: "create" }]]);
  for (const assistant of choices.assistants) {
    const state = readiness(assistant);
    const note = state === "ready" ? "ready" : state === "update" ? "pi will update it" : "no phone line";
    agentLabels.set(`${assistant.name} (${note})`, { kind: "existing", assistant });
  }
  const agentChoice = await ctx.ui.select("Which Telnyx AI Assistant should make the calls?", [...agentLabels.keys()]);
  const agent = agentChoice === undefined ? undefined : agentLabels.get(agentChoice);
  if (!agent) return undefined;
  if (agent.kind === "existing" && readiness(agent.assistant) === "no-line") {
    throw new Error(`"${agent.assistant.name}" has no phone line. Turn on telephony for it in the Telnyx portal.`);
  }

  if (choices.numbers.length === 0) throw new Error(`Your Telnyx account has no phone numbers. Buy one at ${BUY_NUMBER_URL}.`);
  const numberLabels = new Map(choices.numbers.map((number) => [`${formatNumber(number.phoneNumber)}${number.connectionName ? ` (on ${number.connectionName})` : ""}`, number]));
  const numberChoice = await ctx.ui.select("Which number should calls come from?", [...numberLabels.keys()]);
  const number = numberChoice === undefined ? undefined : numberLabels.get(numberChoice);
  if (!number) return undefined;

  const plan: SetupPlan = { apiKey, owner: { name, number: ownerNumber }, agentName, agent, number };
  const summary = planTasks(plan)
    .map((task) => `• ${task.label}${task.note ? `. ${task.note}` : ""}`)
    .join("\n");
  if (!(await ctx.ui.confirm("Set up phone calls?", summary))) return undefined;

  const saved = await service.apply(plan, config, { task: () => {} });
  ctx.ui.notify(`Phone calls are ready. ${saved.agentName} calls from ${formatNumber(saved.from ?? "")}. Run /telnyx test to try it.`, "info");
  return saved;
}

/** The configured voice agent when pi can brief it, or what is wrong with it. */
export type AgentCheck = { assistant: Assistant } | { problem: string };

export async function verifyAgent(config: CallConfig, apiKey: ApiKey | undefined): Promise<AgentCheck> {
  if (!apiKey) return { problem: "No API key. Run setup." };
  if (!config.assistantId) return { problem: "No voice agent. Run setup." };
  let assistant: Assistant | undefined;
  try {
    assistant = await new TelnyxClient({ apiKey: apiKey.key, baseUrl: config.baseUrl, timeoutMs: 10_000 }).getAssistant(config.assistantId);
  } catch (error) {
    if (error instanceof TelnyxError && (error.status === 401 || error.status === 403)) {
      return { problem: apiKey.source === "env" ? "Telnyx rejected TELNYX_API_KEY." : "Telnyx rejected the saved API key. Run setup again." };
    }
    throw error;
  }
  if (!assistant) return { problem: "The voice agent no longer exists in Telnyx. Run setup again." };
  const state = readiness(assistant);
  if (state === "no-line") return { problem: "The voice agent has no phone line. Turn on telephony for it in the portal." };
  if (state === "update") return { problem: "The voice agent's script was changed in Telnyx. Run setup again." };
  return { assistant };
}

/** `/telnyx status` as text, for hosts without the TUI. */
export async function statusLines(paths: ConfigPaths): Promise<string[]> {
  const config = await loadConfig(paths);
  const apiKey = await loadApiKey(paths);
  const lines = [
    `Config: ${paths.config}`,
    `API key: ${apiKey ? (apiKey.source === "env" ? "TELNYX_API_KEY" : paths.keys) : "missing"}`,
    `Calls you: ${config.owner.name ?? "?"} ${config.owner.number ? formatNumber(config.owner.number) : "(no number)"}`,
    `Calls from: ${config.from ? formatNumber(config.from) : "missing"}`,
    `Contacts: ${Object.keys(config.contacts).join(", ") || "none"}`,
    `Confirm calls: ${config.confirmCalls} · max ${config.maxMinutes} min · voicemail ${config.voicemail ? "on" : "off"}`,
  ];
  if (!apiKey || !config.assistantId || !config.from || !config.owner.number) {
    lines.push("Not ready. Run /telnyx setup.");
    return lines;
  }
  const check = await verifyAgent(config, apiKey);
  if ("problem" in check) lines.push(`Not ready: ${check.problem}`);
  else lines.push(`Voice: ${summarize(check.assistant.settings)}`, `Ready. Voice agent ${config.assistantId}.`);
  return lines;
}

async function ask(ctx: ExtensionCommandContext, title: string, current: string | undefined): Promise<string | undefined> {
  const value = await ctx.ui.input(current ? `${title} (Enter keeps ${current})` : title, current ?? "");
  if (value === undefined) return undefined;
  return value.trim() || current;
}
