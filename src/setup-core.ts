import { ASSISTANT_NAME, hasBriefableGreeting, isBriefable, templateFields } from "./assistant.ts";
import { saveApiKey, saveConfig, type ApiKey, type CallConfig, type ConfigPaths } from "./config.ts";
import { limitIncoming } from "./incoming.ts";
import { formatNumber } from "./phone.ts";
import { createVoiceAgent } from "./setup-voice.ts";
import { TelnyxClient, TelnyxError, type Assistant, type PhoneNumber } from "./telnyx.ts";

export const API_KEYS_URL = "https://portal.telnyx.com/#/app/api-keys";
export const BUY_NUMBER_URL = "https://portal.telnyx.com/#/app/numbers/search-numbers";
export const PORTAL_URL = "https://portal.telnyx.com/#/app/ai/assistants";
export const SIGN_UP_URL = "https://telnyx.com/sign-up";

export interface SetupChoices {
  numbers: PhoneNumber[];
  assistants: Assistant[];
}

export type AgentChoice = { kind: "create" } | { kind: "existing"; assistant: Assistant };

/** Everything the user picked. Telnyx and the config change only when a plan is applied. */
export interface SetupPlan {
  apiKey: ApiKey;
  owner: { name: string; number: string };
  agentName: string;
  agent: AgentChoice;
  number: PhoneNumber;
}

export type TaskId = "agent" | "protect" | "route" | "save";
/** A skipped task failed without stopping the setup. */
export type TaskState = "pending" | "running" | "done" | "failed" | "skipped";

export interface SetupTask {
  id: TaskId;
  label: string;
  /** A consequence the user should read before applying, such as a number moving off another app. */
  note?: string;
}

export type AgentReadiness = "ready" | "update" | "no-line";

export interface ApplyEvents {
  task(id: TaskId, state: TaskState): void;
  /** The voice agent exists and can be briefed. A retry should reuse it instead of creating another. */
  agentReady?(assistant: Assistant): void;
}

export interface SetupService {
  connect(key: string, signal?: AbortSignal): Promise<SetupChoices>;
  apply(plan: SetupPlan, config: CallConfig, events: ApplyEvents): Promise<CallConfig>;
}

/** Whether pi can brief the assistant as it is, after an update, or not at all. */
export function readiness(assistant: Assistant): AgentReadiness {
  if (!assistant.texmlAppId) return "no-line";
  return isBriefable(assistant) && hasBriefableGreeting(assistant) ? "ready" : "update";
}

export function agentLabel(choice: AgentChoice): string {
  return choice.kind === "create" ? ASSISTANT_NAME : choice.assistant.name;
}

export function agentAppId(choice: AgentChoice): string | undefined {
  return choice.kind === "existing" ? choice.assistant.texmlAppId : undefined;
}

/** The steps applyPlan runs, worded for the review screen. */
export function planTasks(plan: SetupPlan): SetupTask[] {
  const tasks: SetupTask[] = [];
  if (plan.agent.kind === "create") {
    tasks.push({ id: "agent", label: `Create the voice agent "${ASSISTANT_NAME}"` });
    tasks.push({ id: "protect", label: "Limit incoming calls to one at a time" });
  } else if (readiness(plan.agent.assistant) === "update") {
    tasks.push({
      id: "agent",
      label: `Let pi brief "${plan.agent.assistant.name}" for each call`,
      note: "Its instructions and greeting become pi's call script. Its voice, model, and tools stay.",
    });
  } else {
    tasks.push({ id: "agent", label: `Use the voice agent "${plan.agent.assistant.name}"` });
  }

  const [first] = tasks;
  if (first && plan.agent.kind === "existing" && plan.agent.assistant.recordsCalls) {
    first.note = [first.note, "It records calls. You can change that later under Voice and sound."].filter(Boolean).join(" ");
  }

  const appId = agentAppId(plan.agent);
  const number = formatNumber(plan.number.phoneNumber);
  if (appId === undefined || plan.number.connectionId !== appId) {
    tasks.push({
      id: "route",
      label: `Route ${number} to the voice agent`,
      note: plan.number.connectionName
        ? `It now goes to ${plan.number.connectionName}. Calls to it will reach the voice agent.`
        : "Calls to it will reach the voice agent.",
    });
  }

  tasks.push({
    id: "save",
    label: plan.apiKey.source === "env" ? "Save settings (the key stays in TELNYX_API_KEY)" : "Save settings and the key (owner-only files)",
  });
  return tasks;
}

/** Applies a plan, reporting each task. Errors carry a sentence the user can act on. */
export async function applyPlan(
  client: TelnyxClient,
  paths: ConfigPaths,
  plan: SetupPlan,
  config: CallConfig,
  events: ApplyEvents,
): Promise<CallConfig> {
  const tasks = new Set(planTasks(plan).map((task) => task.id));
  const run = async <T>(id: TaskId, work: () => Promise<T>): Promise<T> => {
    events.task(id, "running");
    try {
      const result = await work();
      events.task(id, "done");
      return result;
    } catch (error) {
      events.task(id, "failed");
      throw error;
    }
  };

  const options = {
    agentName: plan.agentName,
    ownerName: config.sayOwner ? plan.owner.name : undefined,
    maxMinutes: config.maxMinutes,
    discloseAI: config.discloseAI,
    announceRecording: config.announceRecording,
  };
  const assistant = await run("agent", async () => {
    let chosen: Assistant;
    if (plan.agent.kind === "create") {
      chosen = await createVoiceAgent(client, options);
    } else if (readiness(plan.agent.assistant) === "update") {
      const { assistant } = plan.agent;
      chosen = await client.updateAssistant(assistant.id, templateFields(assistant, { ...options, recorded: assistant.recordsCalls }));
    } else {
      chosen = plan.agent.assistant;
    }
    if (!chosen.texmlAppId) chosen = (await client.getAssistant(chosen.id)) ?? chosen;
    if (!chosen.texmlAppId) {
      throw new Error(`"${chosen.name}" has no phone line. Turn on telephony for it in the Telnyx portal, then try again.`);
    }
    events.agentReady?.(chosen);
    return chosen;
  });

  const appId = assistant.texmlAppId as string;
  if (tasks.has("protect")) {
    events.task("protect", "running");
    // Calls work without the limit, so a failure here must not stop the setup. Incoming calls can set it later.
    await limitIncoming(client, appId, 1).then(
      () => events.task("protect", "done"),
      () => events.task("protect", "skipped"),
    );
  }
  if (tasks.has("route") && plan.number.connectionId !== appId) {
    await run("route", () => client.assignNumber(plan.number.id, appId));
  } else if (tasks.has("route")) {
    events.task("route", "done");
  }

  return run("save", async () => {
    const next: CallConfig = {
      ...config,
      assistantId: assistant.id,
      texmlAppId: appId,
      from: plan.number.phoneNumber,
      owner: { ...plan.owner },
      agentName: plan.agentName,
    };
    if (plan.apiKey.source === "file") await saveApiKey(paths, plan.apiKey.key);
    await saveConfig(paths, next);
    return next;
  });
}

export function telnyxSetupService(paths: ConfigPaths, baseUrl: string): SetupService {
  let client: TelnyxClient | undefined;
  return {
    async connect(key, signal) {
      client = new TelnyxClient({ apiKey: key, baseUrl });
      try {
        const [numbers, assistants] = await Promise.all([client.listPhoneNumbers(signal), client.listAssistants(signal)]);
        return { numbers, assistants };
      } catch (error) {
        throw new Error(describeKeyError(error));
      }
    },
    async apply(plan, config, events) {
      client ??= new TelnyxClient({ apiKey: plan.apiKey.key, baseUrl });
      return applyPlan(client, paths, plan, config, events);
    },
  };
}

function describeKeyError(error: unknown): string {
  if (error instanceof TelnyxError && (error.status === 401 || error.status === 403)) {
    return "Telnyx rejected this key. Copy a new one from the portal.";
  }
  return (error as Error).message;
}
