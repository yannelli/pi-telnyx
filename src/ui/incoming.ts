import { matchesKey } from "@earendil-works/pi-tui";
import { ASSISTANT_NAME } from "../assistant.ts";
import type { Incoming, IncomingService, IncomingSettings, SpamPolicy } from "../incoming.ts";
import { same } from "../voice-draft.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; incoming: Incoming; draft: IncomingSettings };
type SettingId = keyof IncomingSettings;

interface Setting {
  label: string;
  help: string;
  choices: ReadonlyArray<{ value: IncomingSettings[SettingId]; label: string }>;
}

const YES_NO = [
  { value: false, label: "no" },
  { value: true, label: "yes" },
];

const SETTINGS: Record<SettingId, Setting> = {
  atOnce: {
    label: "Calls at once",
    help: "Telnyx turns away callers past this limit. One keeps a flood of calls from running up your bill.",
    choices: [1, 2, 3, 5, 10, undefined].map((value) => ({ value, label: value === undefined ? "no limit" : String(value) })),
  },
  spam: {
    label: "Spam calls",
    help: "Telnyx checks each caller and can label or turn away likely fraud. It charges a monthly fee per number for this.",
    choices: ([["disabled", "not checked"], ["flag_calls", "labeled"], ["reject_calls", "turned away"]] as Array<[SpamPolicy, string]>).map(([value, label]) => ({ value, label })),
  },
  webCalls: {
    label: "Calls from websites",
    help: "Lets anyone who has the voice agent's id talk to it from a web page, at your cost. Leave it off unless you use the Telnyx widget.",
    choices: YES_NO,
  },
  sayOwner: { label: "Say your name", help: "Callers hear whose assistant this is. Off, strangers learn nothing about you.", choices: YES_NO },
};
const IDS = Object.keys(SETTINGS) as SettingId[];

/** What happens when someone calls the voice agent's number. */
export class IncomingScreen implements Screen {
  readonly title = "Incoming calls";
  readonly #context: ScreenContext;
  readonly #service: IncomingService;
  readonly #list = new ListView([], 6);
  #state: State = { kind: "loading" };
  #saving = false;

  constructor(context: ScreenContext, service: IncomingService) {
    this.#context = context;
    this.#service = service;
    this.#load();
  }

  right(): string | undefined {
    const { theme } = this.#context;
    if (this.#saving) return theme.fg("accent", "saving…");
    return this.#changed().length > 0 ? theme.fg("warning", `● ${this.#changed().length} unsaved`) : undefined;
  }

  body(width: number): string[] {
    const { theme, ports } = this.#context;
    const muted = (text: string) => wrap(text, width).map((line) => theme.fg("muted", line));
    const state = this.#state;
    if (state.kind === "loading") return muted("Reading the settings from Telnyx…");
    if (state.kind === "error") return wrap(state.message, width).map((line) => theme.fg("error", line));
    this.#list.setRows(this.#rows(state.draft));
    const lines = [
      ...wrap("Callers hear that this line only makes outgoing calls, then the voice agent hangs up. They never reach pi.", width),
      "",
      ...this.#list.render(theme, width),
      "",
      ...muted(SETTINGS[this.#selected()].help),
    ];
    if (state.incoming.assistant.name !== ASSISTANT_NAME) lines.push("", ...muted(`These also apply to other calls "${state.incoming.assistant.name}" takes.`));
    lines.push("", ...muted(`Every call ends after ${ports.config.maxMinutes} minutes at most, or after ${this.#silence(state.incoming)} seconds of silence.`));
    return lines;
  }

  hints(): Hint[] {
    if (this.#state.kind === "error") return [["enter", "try again"], ["esc", "back"]];
    if (this.#state.kind === "loading") return [["esc", "back"]];
    return [["↑↓", "move"], ["←→", "change"], ...(this.#changed().length > 0 ? ([["s", "save"], ["esc", "discard"]] as Hint[]) : ([["esc", "back"]] as Hint[]))];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    const state = this.#state;
    if (this.#saving) return undefined;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (state.kind === "error" && keys.matches(data, "tui.select.confirm")) this.#load();
    if (state.kind !== "ready") return undefined;
    if (matchesKey(data, "s")) {
      if (this.#changed().length > 0) this.#save(state);
      return undefined;
    }
    if (matchesKey(data, "left")) this.#step(state.draft, -1);
    else if (matchesKey(data, "right") || matchesKey(data, "space")) this.#step(state.draft, 1);
    else if (this.#list.handle(data, keys) === "select") this.#step(state.draft, 1);
    return undefined;
  }

  #step(draft: IncomingSettings, step: 1 | -1): void {
    const id = this.#selected();
    const { choices } = SETTINGS[id];
    const at = choices.findIndex((choice) => choice.value === draft[id]);
    const next = choices[(Math.max(0, at) + step + choices.length) % choices.length];
    Object.assign(draft, { [id]: next?.value });
  }

  #save(state: State & { kind: "ready" }): void {
    this.#saving = true;
    this.#service.save(state.incoming, state.draft).then(
      (incoming) => {
        this.#saving = false;
        this.#state = { kind: "ready", incoming, draft: { ...incoming.settings } };
        this.#context.save((config) => {
          config.sayOwner = incoming.settings.sayOwner;
        }, "Saved to Telnyx.");
      },
      (error: unknown) => {
        this.#context.flash(`Not saved: ${(error as Error).message}`, "error");
        this.#reload(state.draft);
      },
    );
  }

  /** A failed save can leave some changes on Telnyx, so the next one starts from what is there now. */
  #reload(draft: IncomingSettings): void {
    this.#service.load().then(
      (incoming) => this.#show({ kind: "ready", incoming, draft }),
      (error: unknown) => this.#show({ kind: "error", message: (error as Error).message }),
    );
  }

  #show(state: State): void {
    this.#saving = false;
    this.#state = state;
    this.#context.render();
  }

  #load(): void {
    this.#state = { kind: "loading" };
    this.#service.load().then(
      (incoming) => this.#show({ kind: "ready", incoming, draft: { ...incoming.settings } }),
      (error: unknown) => this.#show({ kind: "error", message: (error as Error).message }),
    );
  }

  #changed(): SettingId[] {
    const state = this.#state;
    return state.kind === "ready" ? IDS.filter((id) => !same(state.incoming.settings[id], state.draft[id])) : [];
  }

  #selected(): SettingId {
    return (this.#list.selected()?.id ?? "atOnce") as SettingId;
  }

  #silence(incoming: Incoming): number {
    return Number(incoming.assistant.settings.telephony_settings.user_idle_timeout_secs ?? 40);
  }

  #rows(draft: IncomingSettings): Row[] {
    const changed = this.#changed();
    return IDS.map((id) => ({
      id,
      label: SETTINGS[id].label,
      detail: SETTINGS[id].choices.find((choice) => choice.value === draft[id])?.label ?? String(draft[id]),
      tag: changed.includes(id) ? { text: "●", tone: "warning" as const } : undefined,
    }));
  }
}
