import { matchesKey } from "@earendil-works/pi-tui";
import type { CallConfig, ConfirmPolicy } from "../config.ts";
import { TextField } from "./field.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

const POLICIES: readonly ConfirmPolicy[] = ["unlisted", "always", "never"];
const MINUTES = [3, 5, 10, 15, 30, 60];
const RING = [20, 30, 45, 60];

type SettingId = "confirmCalls" | "maxMinutes" | "ringSeconds" | "voicemail" | "keepHistory" | "agentName";

const DESCRIPTIONS: Record<SettingId, string> = {
  confirmCalls: "Who pi may call without asking you. Asking before new numbers lets pi call you and your contacts freely.",
  maxMinutes: "Telnyx ends a call at this length.",
  ringSeconds: "How long the phone rings before the call counts as not answered.",
  voicemail: "Detects answering machines and leaves a short message instead of asking the questions.",
  keepHistory: "Keeps recent calls and their transcripts on this machine in an owner-only file, for Recent calls.",
  agentName: "The name the voice agent gives on calls.",
};

export function describeConfirm(policy: ConfirmPolicy): string {
  return policy === "unlisted" ? "asks before new numbers" : policy === "always" ? "asks before every call" : "never asks";
}

/** Next value in `values` after `current` in direction `step`, wrapping around. A value not in the list moves to its nearest neighbor in that direction. */
export function cycle<T extends number | string>(values: readonly T[], current: T, step: 1 | -1): T {
  const index = values.indexOf(current);
  if (index >= 0) return values[(index + step + values.length) % values.length] as T;
  if (typeof current === "number") {
    const numbers = values as readonly unknown[] as readonly number[];
    const found = step === 1 ? numbers.findIndex((value) => value > current) : findLastIndex(numbers, (value) => value < current);
    if (found >= 0) return values[found] as T;
  }
  return (step === 1 ? values[0] : values[values.length - 1]) as T;
}

function findLastIndex<T>(values: readonly T[], test: (value: T) => boolean): number {
  for (let index = values.length - 1; index >= 0; index--) if (test(values[index] as T)) return index;
  return -1;
}

/** Call settings. Each change saves at once. */
export class SettingsScreen implements Screen {
  readonly title = "Settings";
  readonly #context: ScreenContext;
  readonly #list = new ListView([], 9);

  constructor(context: ScreenContext) {
    this.#context = context;
    this.#list.setRows(rows(context.ports.config));
  }

  body(width: number): string[] {
    const { theme, ports } = this.#context;
    this.#list.setRows(rows(ports.config));
    const id = this.#list.selected()?.id as SettingId | undefined;
    const lines = this.#list.render(theme, width);
    if (id) lines.push("", ...wrap(DESCRIPTIONS[id], width).map((line) => theme.fg("muted", line)));
    return lines;
  }

  hints(): Hint[] {
    return [["↑↓", "move"], ["←→", "change"], ["enter", "change"], ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    const id = this.#list.selected()?.id as SettingId | undefined;
    if (!id) return undefined;
    if (matchesKey(data, "left")) return this.#change(id, -1);
    if (matchesKey(data, "right") || matchesKey(data, "space")) return this.#change(id, 1);
    if (this.#list.handle(data, keys) === "select") return this.#change(id, 1);
    return undefined;
  }

  #change(id: SettingId, step: 1 | -1): ScreenResult | undefined {
    if (id === "agentName") return { kind: "push", screen: new AgentNameForm(this.#context) };
    this.#context.save((config) => {
      if (id === "confirmCalls") config.confirmCalls = cycle(POLICIES, config.confirmCalls, step);
      else if (id === "maxMinutes") config.maxMinutes = cycle(MINUTES, config.maxMinutes, step);
      else if (id === "ringSeconds") config.ringSeconds = cycle(RING, config.ringSeconds, step);
      else if (id === "voicemail") config.voicemail = !config.voicemail;
      else if (id === "keepHistory") config.keepHistory = !config.keepHistory;
    }, "Saved.");
    return undefined;
  }
}

function rows(config: CallConfig): Row[] {
  const onOff = (value: boolean) => (value ? "on" : "off");
  return [
    {
      id: "confirmCalls",
      label: "Ask before calling",
      detail: describeConfirm(config.confirmCalls),
      tag: config.confirmCalls === "never" ? { text: "careful", tone: "warning" } : undefined,
    },
    { id: "maxMinutes", label: "Longest call", detail: `${config.maxMinutes} min` },
    { id: "ringSeconds", label: "Ring for", detail: `${config.ringSeconds} s` },
    { id: "voicemail", label: "Detect voicemail", detail: onOff(config.voicemail) },
    { id: "keepHistory", label: "Keep recent calls", detail: onOff(config.keepHistory) },
    { id: "agentName", label: "Voice agent's name", detail: config.agentName },
  ];
}

class AgentNameForm implements Screen {
  readonly title = "Voice agent's name";
  readonly #context: ScreenContext;
  readonly #field: TextField;

  constructor(context: ScreenContext) {
    this.#context = context;
    this.#field = new TextField({
      label: "Name",
      value: context.ports.config.agentName,
      validate: (value) => (!value ? "Enter a name." : value.length > 30 ? "Use 30 characters or fewer." : undefined),
    });
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    const error = this.#field.error();
    return [...this.#field.render(theme, true, width), ...(error && this.#field.value.trim() === "" ? ["", theme.fg("error", `✕ ${error}`)] : [])];
  }

  hints(): Hint[] {
    return [["enter", "save"], ["esc", "cancel"]];
  }

  handle(data: string): ScreenResult | undefined {
    if (this.#context.keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (matchesKey(data, "enter")) {
      if (!this.#field.isValid()) return undefined;
      const name = this.#field.value.trim();
      this.#context.save((config) => {
        config.agentName = name;
      }, `Saved. The voice agent is now ${name}.`);
      return { kind: "pop" };
    }
    this.#field.handle(data);
    return undefined;
  }
}
