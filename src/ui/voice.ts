import { matchesKey } from "@earendil-works/pi-tui";
import { ASSISTANT_NAME } from "../assistant.ts";
import type { Assistant, AssistantSettings } from "../telnyx.ts";
import type { VoiceService } from "../voice-service.ts";
import { same, valueOf, write, type VoiceSetting } from "../voice-draft.ts";
import { VOICE_SETTINGS, changed, describeValue, voiceModel } from "../voice-settings.ts";
import { readModels } from "../models.ts";
import { CostLine } from "./cost.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";
import { TextForm } from "./text-form.ts";
import { VoicePicker } from "./voice-picker.ts";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; assistant: Assistant; draft: AssistantSettings };

/** The voice agent's own settings. Changes collect in a draft and go to Telnyx together. */
export class VoiceScreen implements Screen {
  readonly title = "Voice and sound";
  readonly #context: ScreenContext;
  readonly #service: VoiceService;
  readonly #list = new ListView([], 9);
  #state: State = { kind: "loading" };
  readonly #cost: CostLine;
  /** Names for ids that end in a UUID, once Telnyx has listed the voices. */
  readonly #names = new Map<string, string>();
  #saving = false;
  #leaving = false;

  constructor(context: ScreenContext, service: VoiceService) {
    this.#context = context;
    this.#cost = new CostLine(context);
    this.#service = service;
    this.#load();
  }

  right(): string | undefined {
    const { theme } = this.#context;
    if (this.#saving) return theme.fg("accent", "saving…");
    const count = this.#changes().length;
    return count > 0 ? theme.fg("warning", `● ${count} unsaved`) : undefined;
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    const muted = (text: string) => wrap(text, width).map((line) => theme.fg("muted", line));
    const state = this.#state;
    if (state.kind === "loading") return muted("Reading the settings from Telnyx…");
    if (state.kind === "error") return wrap(state.message, width).map((line) => theme.fg("error", line));
    if (this.#leaving) {
      return [
        theme.bold("Save these changes to Telnyx?"),
        "",
        ...this.#changes().map((setting) => `${theme.fg("muted", `${setting.label}:`)} ${this.#describe(state.assistant.settings, setting)} ${theme.fg("dim", "→")} ${this.#describe(state.draft, setting)}`),
      ];
    }
    this.#list.setRows(this.#rows(state));
    const lines = this.#list.render(theme, width);
    const setting = this.#selected();
    if (setting) lines.push("", ...muted(setting.help));
    const cost = this.#cost.render(state.draft, readModels(state.assistant).main);
    if (cost) lines.push("", ...wrap(cost, width).map((line) => theme.fg("accent", line)));
    if (state.assistant.name !== ASSISTANT_NAME) lines.push("", ...muted(`These also apply to other calls "${state.assistant.name}" takes.`));
    return lines;
  }

  hints(): Hint[] {
    if (this.#state.kind === "error") return [["enter", "try again"], ["esc", "back"]];
    if (this.#state.kind === "loading") return [["esc", "back"]];
    if (this.#leaving) return [["enter", "save"], ["d", "discard"], ["esc", "keep editing"]];
    const edit: Hint[] = this.#selected()?.choices ? [["←→", "change"]] : [["enter", "edit"]];
    return [["↑↓", "move"], ...edit, ...(this.#changes().length > 0 ? ([["s", "save"]] as Hint[]) : []), ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    const cancel = keys.matches(data, "tui.select.cancel");
    const state = this.#state;
    if (this.#saving) return undefined;
    if (state.kind !== "ready") {
      if (state.kind === "error" && keys.matches(data, "tui.select.confirm")) this.#load();
      return cancel ? { kind: "pop" } : undefined;
    }
    if (this.#leaving) {
      if (matchesKey(data, "d")) return { kind: "pop" };
      if (cancel) this.#leaving = false;
      else if (keys.matches(data, "tui.select.confirm")) this.#save(state, true);
      return undefined;
    }
    if (cancel) {
      if (this.#changes().length === 0) return { kind: "pop" };
      this.#leaving = true;
      return undefined;
    }
    if (matchesKey(data, "s")) {
      if (this.#changes().length > 0) this.#save(state, false);
      return undefined;
    }
    const setting = this.#selected();
    if (setting && matchesKey(data, "left")) return this.#change(state, setting, -1);
    if (setting && (matchesKey(data, "right") || matchesKey(data, "space"))) return this.#change(state, setting, 1);
    if (this.#list.handle(data, keys) === "select" && setting) return this.#change(state, setting, 1);
    return undefined;
  }

  #change(state: State & { kind: "ready" }, setting: VoiceSetting, step: 1 | -1): ScreenResult | undefined {
    const { draft } = state;
    if (setting.id === "voice") {
      const current = String(valueOf(draft, setting));
      return { kind: "push", screen: new VoicePicker(this.#context, this.#service, current, (voice) => write(draft, setting, voice.id)) };
    }
    if (!setting.choices) {
      const form = { label: setting.label, value: String(valueOf(draft, setting)), help: setting.help };
      return { kind: "push", screen: new TextForm(this.#context, setting.label, form, (value) => write(draft, setting, value)) };
    }
    const at = setting.choices.findIndex((choice) => same(choice.value, valueOf(draft, setting)));
    // A value set elsewhere may not be in the list: right goes to the first choice, left to the last.
    const next = at < 0 ? (step === 1 ? 0 : setting.choices.length - 1) : (at + step + setting.choices.length) % setting.choices.length;
    write(draft, setting, setting.choices[next]?.value);
    return undefined;
  }

  #save(state: State & { kind: "ready" }, leave: boolean): void {
    this.#saving = true;
    this.#leaving = false;
    this.#service.save(state.assistant, state.draft).then(
      (assistant) => {
        this.#saving = false;
        this.#state = { kind: "ready", assistant, draft: structuredClone(assistant.settings) };
        this.#context.flash("Saved to Telnyx. The next call uses it.");
        if (leave) this.#context.leave(this);
      },
      (error: unknown) => {
        this.#saving = false;
        this.#context.flash(`Not saved: ${(error as Error).message}`, "error");
      },
    );
  }

  #load(): void {
    this.#state = { kind: "loading" };
    this.#service.load().then(
      (assistant) => {
        this.#state = { kind: "ready", assistant, draft: structuredClone(assistant.settings) };
        this.#context.render();
        this.#nameVoices();
      },
      (error: unknown) => {
        this.#state = { kind: "error", message: (error as Error).message };
        this.#context.render();
      },
    );
  }

  #nameVoices(): void {
    this.#service.voices().then(
      (voices) => {
        for (const voice of voices) this.#names.set(voice.id, voice.name);
        this.#context.render();
      },
      // The id is shown instead, and the voice picker reports the error.
      () => undefined,
    );
  }

  #describe(draft: AssistantSettings, setting: VoiceSetting): string {
    const id = setting.id === "voice" ? String(valueOf(draft, setting)) : "";
    const name = this.#names.get(id);
    return name ? `${name} · ${voiceModel(id)}` : describeValue(draft, setting);
  }

  #changes(): VoiceSetting[] {
    return this.#state.kind === "ready" ? changed(this.#state.assistant.settings, this.#state.draft) : [];
  }

  #selected(): VoiceSetting | undefined {
    const id = this.#list.selected()?.id;
    return VOICE_SETTINGS.find((setting) => setting.id === id);
  }

  #rows(state: State & { kind: "ready" }): Row[] {
    const changes = new Set(this.#changes().map((setting) => setting.id));
    let group: string | undefined;
    return VOICE_SETTINGS.filter((setting) => setting.applies?.(state.draft) ?? true).map((setting) => {
      const heading = setting.group === group ? undefined : setting.group;
      group = setting.group;
      return {
        id: setting.id,
        label: setting.label,
        detail: this.#describe(state.draft, setting),
        heading,
        tag: changes.has(setting.id) ? { text: "●", tone: "warning" as const } : undefined,
      };
    });
  }
}
