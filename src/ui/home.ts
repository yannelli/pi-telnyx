import { modelName, readModels } from "../models.ts";
import { formatNumber } from "../phone.ts";
import type { AgentCheck } from "../setup.ts";
import { PORTAL_URL } from "../setup-core.ts";
import { summarize } from "../voice-settings.ts";
import { singleLine } from "./compat.ts";
import { bad, elapsed, link, ok, row, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { InitialScreen, Screen, ScreenContext, ScreenResult } from "./manager.ts";
import { openScreen } from "./screens.ts";
import { describeConfirm } from "./settings.ts";

type Verify = "checking" | AgentCheck;

/** Setup health, live calls, and the way into contacts, recent calls, and settings. */
export class HomeScreen implements Screen {
  readonly title = "pi-telnyx";
  readonly #context: ScreenContext;
  readonly #menu = new ListView([], 10);
  #verify: Verify = "checking";

  constructor(context: ScreenContext) {
    this.#context = context;
    this.#check();
    this.#menu.setRows(this.#rows(), this.#ready() ? "test" : "setup");
  }

  right(): string {
    const theme = this.#context.theme;
    if (!this.#ready()) return theme.fg("warning", "○ not set up");
    if (this.#problem()) return theme.fg("error", "✕ needs attention");
    return theme.fg("success", "● ready");
  }

  body(width: number): string[] {
    const { theme, ports } = this.#context;
    const config = ports.config;
    const mark = (good: boolean) => (good ? ok(theme) : bad(theme));
    const verify = this.#verify;
    const problem = this.#problem();
    const agentValue = !config.assistantId
      ? theme.fg("muted", "not set up")
      : verify === "checking"
        ? `${config.agentName} ${theme.fg("dim", "· checking with Telnyx…")}`
        : problem
          ? theme.fg("error", problem)
          : `${config.agentName} ${theme.fg("dim", `· ${config.assistantId}`)}`;

    const lines = [
      row(theme, mark(Boolean(config.assistantId) && !problem), "Voice agent", agentValue),
      row(theme, mark(Boolean(config.from)), "Calls from", config.from ? formatNumber(config.from) : theme.fg("muted", "not set up")),
      row(
        theme,
        mark(Boolean(config.owner.number)),
        "Calls you",
        config.owner.number ? `${config.owner.name ?? "you"} · ${formatNumber(config.owner.number)}` : theme.fg("muted", "not set up"),
      ),
      row(
        theme,
        mark(ports.keySource !== undefined),
        "API key",
        ports.keySource === "env" ? "TELNYX_API_KEY" : ports.keySource === "file" ? "saved in an owner-only file" : theme.fg("muted", "missing"),
      ),
    ];

    const live = ports.live();
    if (live.length > 0) {
      lines.push("");
      for (const call of live) {
        const state = call.phase === "connected" ? theme.fg("success", "● LIVE") : theme.fg("accent", "◌ CALLING");
        lines.push(`${state} ${theme.fg("dim", elapsed(Date.now() - call.startedAt))}  ${theme.bold(singleLine(call.who))} ${theme.fg("muted", `· ${singleLine(call.purpose)}`)}`);
      }
    }

    this.#menu.setRows(this.#rows(), undefined, "contacts");
    lines.push("", ...this.#menu.render(theme, width), "", theme.fg("dim", link("Telnyx portal ↗", PORTAL_URL)));
    return lines;
  }

  hints(): Hint[] {
    return [["↑↓", "move"], ["enter", "open"], ["esc", "close"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (this.#menu.handle(data, keys) !== "select") return undefined;
    const id = this.#menu.selected()?.id ?? "";
    if (id === "setup") return { kind: "close", action: { kind: "setup" } };
    if (id === "test") return { kind: "close", action: { kind: "test" } };
    if (id.startsWith("hangup:")) return { kind: "close", action: { kind: "hangup", callId: id.slice("hangup:".length) } };
    const screen = openScreen(this.#context, id as InitialScreen);
    return screen && { kind: "push", screen };
  }

  /** The voice agent may have changed on the screen above. */
  resume(): void {
    this.#check();
  }

  #check(): void {
    if (!this.#ready()) return;
    this.#context.ports.verify().then(
      (check) => {
        this.#verify = check;
        this.#context.render();
      },
      (error: unknown) => {
        this.#verify = { problem: (error as Error).message };
        this.#context.render();
      },
    );
  }

  #problem(): string | undefined {
    return typeof this.#verify === "object" && "problem" in this.#verify ? this.#verify.problem : undefined;
  }

  #ready(): boolean {
    const { config, keySource } = this.#context.ports;
    return Boolean(config.assistantId && config.texmlAppId && config.from && config.owner.number && keySource);
  }

  #rows(): Row[] {
    const { config, calls } = this.#context.ports;
    const rows: Row[] = [];
    const ready = this.#ready();
    if (!ready) rows.push({ id: "setup", label: "Set up phone calls", detail: "guided, about 2 minutes", tag: { text: "start here", tone: "accent" } });
    for (const call of this.#context.ports.live()) rows.push({ id: `hangup:${call.callId}`, label: `Hang up on ${call.who}`, tag: { text: "live", tone: "error" } });
    if (ready) rows.push({ id: "test", label: "Call me now", detail: "a short test call" });
    const contactCount = Object.keys(config.contacts).length;
    rows.push({ id: "contacts", label: "Contacts", detail: contactCount === 1 ? "1 saved" : `${contactCount} saved` });
    rows.push({ id: "history", label: "Recent calls", detail: calls.length === 0 ? "none yet" : String(calls.length) });
    if (ready && this.#context.ports.voice) {
      const assistant = typeof this.#verify === "object" && "assistant" in this.#verify ? this.#verify.assistant : undefined;
      const main = assistant && readModels(assistant).main;
      rows.push({ id: "voice", label: "Voice and sound", detail: assistant ? summarize(assistant.settings) : "voice, noise cancelling, recording" });
      rows.push({ id: "model", label: "Model", detail: assistant ? (main ? modelName(main) : "Telnyx default") : "main and backup" });
      rows.push({ id: "incoming", label: "Incoming calls", detail: "limits and spam" });
      rows.push({ id: "cost", label: "Cost and speed", detail: "per minute and per call" });
    }
    rows.push({ id: "settings", label: "Settings", detail: `${describeConfirm(config.confirmCalls)} · ${config.maxMinutes} min max` });
    if (ready) rows.push({ id: "setup", label: "Run setup again", detail: "change the key, voice agent, or number" });
    return rows;
  }
}
