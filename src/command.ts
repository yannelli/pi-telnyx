import type { ExtensionAPI, ExtensionCommandContext, RegisteredCommand } from "@earendil-works/pi-coding-agent";
import type { CallBrief } from "./brief.ts";
import { loadApiKey, loadConfig, saveConfig } from "./config.ts";
import { describeTarget, resolveTarget } from "./phone.ts";
import { telnyxCostService } from "./cost-service.ts";
import { syncIncomingGreeting, telnyxIncomingService } from "./incoming.ts";
import { telnyxModelService } from "./model-service.ts";
import { dial, explainFailure, loadReady } from "./ready.ts";
import { summaryLine } from "./report.ts";
import { lostTrack, type Runtime } from "./runtime.ts";
import { telnyxSetupService } from "./setup-core.ts";
import { runDialogSetup, statusLines, verifyAgent } from "./setup.ts";
import { forgetCalls, loadStore } from "./store.ts";
import { TelnyxClient } from "./telnyx.ts";
import { SCREENS, openManager, type InitialScreen, type ManagerAction } from "./ui/manager.ts";
import { openSetupWizard, type WizardResult } from "./ui/wizard.ts";
import { telnyxVoiceService } from "./voice-service.ts";

const SUBCOMMANDS = [
  { value: "setup", label: "setup", description: "Guided setup: key, voice agent, caller ID" },
  { value: "test", label: "test", description: "Call yourself now" },
  { value: "contacts", label: "contacts", description: "Add, edit, or delete contacts" },
  { value: "history", label: "history", description: "Recent calls and their transcripts" },
  { value: "voice", label: "voice", description: "Voice, noise cancelling, and recording" },
  { value: "model", label: "model", description: "Main and backup language models" },
  { value: "incoming", label: "incoming", description: "Limits and spam checks for people who call" },
  { value: "cost", label: "cost", description: "Cost per minute and reply time" },
  { value: "settings", label: "settings", description: "Confirmations, greetings, call length, voicemail, asking pi" },
  { value: "hangup", label: "hangup", description: "Hang up a call in progress" },
  { value: "status", label: "status", description: "Check the setup" },
];

export function telnyxCommand(
  pi: Pick<ExtensionAPI, "exec">, runtime: Runtime, syncReply: (on: boolean) => Promise<void>,
): Omit<RegisteredCommand, "sourceInfo"> {
  const paths = runtime.paths;

  return {
    name: "telnyx",
    description: "Phone calls: manage, set up, test, or hang up",
    getArgumentCompletions: (prefix: string) => {
      const items = SUBCOMMANDS.filter((item) => item.value.startsWith(prefix.trim().toLowerCase()));
      return items.length > 0 ? items : null;
    },
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      runtime.attach(ctx);
      const subcommand = (args.trim().split(/\s+/)[0] ?? "").toLowerCase();
      try {
        await route(subcommand, ctx);
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  };

  async function route(subcommand: string, ctx: ExtensionCommandContext): Promise<void> {
    if (subcommand === "test") return testCall(ctx);
    if (subcommand === "hangup") return hangup(ctx);
    if (ctx.mode !== "tui") {
      if (subcommand === "setup") {
        await runDialogSetup(ctx, paths);
        return;
      }
      ctx.ui.notify((await statusLines(paths)).join("\n"), "info");
      return;
    }
    if (subcommand === "setup") {
      const result = await setup(ctx);
      return result.chooseVoice ? manage(ctx, "voice") : undefined;
    }
    if (subcommand === "" || subcommand === "status") return manage(ctx);
    const screen = SCREENS.find((id) => id === subcommand);
    if (screen) return manage(ctx, screen);
    ctx.ui.notify(`Unknown subcommand "${subcommand}". Run /telnyx, or use ${SUBCOMMANDS.map((item) => item.value).join(", ")}.`, "warning");
  }

  /** The manager, reopened after setup or a hangup so its status stays current. */
  async function manage(ctx: ExtensionCommandContext, initial?: InitialScreen): Promise<void> {
    let screen = initial;
    for (;;) {
      const action = await showManager(ctx, screen);
      screen = undefined;
      if (action.kind === "setup") {
        const result = await setup(ctx);
        if (result.testCall) return;
        if (result.chooseVoice) screen = "voice";
        continue;
      }
      if (action.kind === "test") return testCall(ctx);
      if (action.kind === "hangup") {
        try {
          await runtime.hangup(action.callId);
          ctx.ui.notify("Hanging up.", "info");
        } catch (error) {
          ctx.ui.notify((error as Error).message, "warning");
        }
        continue;
      }
      return;
    }
  }

  async function showManager(ctx: ExtensionCommandContext, screen?: InitialScreen): Promise<ManagerAction> {
    const [config, apiKey, store] = await Promise.all([loadConfig(paths), loadApiKey(paths), loadStore(paths)]);
    const client = apiKey && config.assistantId ? new TelnyxClient({ apiKey: apiKey.key, baseUrl: config.baseUrl }) : undefined;
    const assistantId = config.assistantId ?? "";
    const { discloseAI, announceRecording } = config;
    let pendingSave: Promise<void> | undefined;
    const action = await openManager(ctx.ui, {
      config,
      keySource: apiKey?.source,
      calls: store.calls,
      live: () => runtime.live.list(),
      saveConfig: async (next) => {
        pendingSave = saveConfig(paths, next);
        await pendingSave;
        await syncReply(next.askPi);
      },
      clearHistory: async () => {
        await forgetCalls(paths);
      },
      verify: () => verifyAgent(config, apiKey),
      voice: client && telnyxVoiceService(client, config, pi.exec.bind(pi)),
      models: client && telnyxModelService(client, assistantId),
      incoming: client && telnyxIncomingService(client, config),
      costs: client && telnyxCostService(client, assistantId),
    }, screen);

    // Telnyx keeps only ten assistant versions. Combine both switches into one update on close.
    if (config.discloseAI !== discloseAI || config.announceRecording !== announceRecording) {
      await pendingSave;
      if (client) {
        await syncIncomingGreeting(client, config).catch((error: unknown) => {
          ctx.ui.notify(`Saved locally. Incoming greeting not updated: ${(error as Error).message}`, "warning");
        });
      } else if (assistantId) {
        ctx.ui.notify("Saved locally. Updating the incoming greeting needs a Telnyx API key.", "warning");
      }
    }
    return action;
  }

  async function setup(ctx: ExtensionCommandContext): Promise<WizardResult> {
    const [config, apiKey] = await Promise.all([loadConfig(paths), loadApiKey(paths)]);
    const result = await openSetupWizard(ctx.ui, {
      config,
      envKey: apiKey?.source === "env" ? apiKey.key : undefined,
      savedKey: apiKey?.source === "file" ? apiKey.key : undefined,
      service: telnyxSetupService(paths, config.baseUrl),
    });
    if (result.testCall) await testCall(ctx);
    else if (result.config && !result.chooseVoice) ctx.ui.notify("Phone calls are ready. Ask pi to call you, or run /telnyx test.", "info");
    return result;
  }

  /** Calls the owner without blocking pi. The live widget shows the call. */
  async function testCall(ctx: ExtensionCommandContext): Promise<void> {
    const ready = await loadReady(paths);
    if ("error" in ready) throw new Error(ready.error.replace("Ask the user to run", "Run"));
    const target = resolveTarget("me", ready.config.owner, ready.config.contacts);
    if ("error" in target) throw new Error(target.error);
    const brief: CallBrief = {
      purpose: "a test of phone calls from pi",
      tldr: "This is a test call from the pi-telnyx extension. If you can hear me, calls from pi work.",
      questions: ["Can you hear me clearly?"],
    };
    const record = await dial(ready, target, brief, { withPi: false }).catch((error: unknown) => {
      throw new Error(explainFailure(error, "placing the test call"));
    });
    ctx.ui.notify(`Calling ${describeTarget(target)}. Pick up to meet ${ready.config.agentName}.`, "info");
    runtime.openLine(record, ready, {
      purpose: brief.purpose,
      toOwner: true,
      background: true,
      deliver: (event) => {
        if (event.kind === "finished") runtime.notify(summaryLine(event.record), event.record.outcome === "completed" ? "info" : "warning");
        else if (event.kind === "failed") runtime.notify(lostTrack(event.error, record), "error");
      },
    });
  }

  async function hangup(ctx: ExtensionCommandContext): Promise<void> {
    const live = runtime.live.list();
    if (live.length === 0) {
      ctx.ui.notify("No calls in progress.", "info");
      return;
    }
    let call = live[0];
    if (live.length > 1) {
      const labels = live.map((item) => `${item.who} · ${item.purpose}`);
      const picked = await ctx.ui.select("Hang up which call?", labels);
      if (picked === undefined) return;
      call = live[labels.indexOf(picked)];
    }
    if (!call) return;
    await runtime.hangup(call.callId);
    ctx.ui.notify(`Hanging up on ${call.who}.`, "info");
  }
}
