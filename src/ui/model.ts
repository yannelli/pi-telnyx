import { matchesKey } from "@earendil-works/pi-tui";
import { ASSISTANT_NAME } from "../assistant.ts";
import type { ModelService } from "../model-service.ts";
import { modelName, readModels, sameModel, type ModelDraft } from "../models.ts";
import type { Assistant } from "../telnyx.ts";
import { CostLine } from "./cost.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";
import { modelPicker } from "./model-flow.ts";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; assistant: Assistant; draft: ModelDraft };
type Slot = keyof ModelDraft;

const HELP: Record<Slot, string> = {
  main: "The language model that decides what to say. A faster model leaves shorter pauses.",
  backup: "Takes over when the main model's provider is down, so the call keeps going.",
};
const LABELS: Record<Slot, string> = { main: "Main model", backup: "Backup model" };

/** The voice agent's language models. Changes collect in a draft and go to Telnyx together. */
export class ModelScreen implements Screen {
  readonly title = "Model";
  readonly #context: ScreenContext;
  readonly #service: ModelService;
  readonly #list = new ListView([], 4);
  #state: State = { kind: "loading" };
  readonly #cost: CostLine;
  #saving = false;
  #leaving = false;

  constructor(context: ScreenContext, service: ModelService) {
    this.#context = context;
    this.#cost = new CostLine(context);
    this.#service = service;
    this.#load();
  }

  right(): string | undefined {
    const { theme } = this.#context;
    if (this.#saving) return theme.fg("accent", "saving…");
    return this.#changes().length > 0 ? theme.fg("warning", `● ${this.#changes().length} unsaved`) : undefined;
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    const muted = (text: string) => wrap(text, width).map((line) => theme.fg("muted", line));
    const state = this.#state;
    if (state.kind === "loading") return muted("Reading the models from Telnyx…");
    if (state.kind === "error") return wrap(state.message, width).map((line) => theme.fg("error", line));
    if (this.#leaving) {
      const before = readModels(state.assistant);
      return [
        theme.bold("Save these changes to Telnyx?"),
        "",
        ...this.#changes().map((slot) => `${theme.fg("muted", `${LABELS[slot]}:`)} ${modelName(before[slot])} ${theme.fg("dim", "→")} ${modelName(state.draft[slot])}`),
      ];
    }
    this.#list.setRows(this.#rows(state));
    const lines = [...this.#list.render(theme, width), "", ...muted(HELP[this.#slot()])];
    const cost = this.#cost.render(state.assistant.settings, state.draft.main);
    if (cost) lines.push("", ...wrap(cost, width).map((line) => theme.fg("accent", line)));
    if (state.assistant.name !== ASSISTANT_NAME) lines.push("", ...muted(`These also apply to other calls "${state.assistant.name}" takes.`));
    return lines;
  }

  hints(): Hint[] {
    if (this.#state.kind === "error") return [["enter", "try again"], ["esc", "back"]];
    if (this.#state.kind === "loading") return [["esc", "back"]];
    if (this.#leaving) return [["enter", "save"], ["d", "discard"], ["esc", "keep editing"]];
    const remove: Hint[] = this.#slot() === "backup" && this.#state.draft.backup ? [["x", "remove"]] : [];
    return [["↑↓", "move"], ["enter", "choose"], ...remove, ...(this.#changes().length > 0 ? ([["s", "save"]] as Hint[]) : []), ["esc", "back"]];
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
    const slot = this.#slot();
    if (matchesKey(data, "x") && slot === "backup") {
      state.draft.backup = undefined;
      return undefined;
    }
    if (this.#list.handle(data, keys) !== "select") return undefined;
    const flow = {
      context: this.#context,
      service: this.#service,
      current: state.draft[slot],
      done: (choice: NonNullable<ModelDraft[Slot]>): ScreenResult => {
        state.draft[slot] = choice;
        return { kind: "return", to: this };
      },
    };
    return { kind: "push", screen: modelPicker(flow, LABELS[slot]) };
  }

  #save(state: State & { kind: "ready" }, leave: boolean): void {
    this.#saving = true;
    this.#leaving = false;
    this.#service.save(state.assistant, state.draft).then(
      (assistant) => {
        this.#saving = false;
        this.#state = { kind: "ready", assistant, draft: readModels(assistant) };
        this.#cost.reload();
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
        this.#state = { kind: "ready", assistant, draft: readModels(assistant) };
        this.#context.render();
      },
      (error: unknown) => {
        this.#state = { kind: "error", message: (error as Error).message };
        this.#context.render();
      },
    );
  }

  #changes(): Slot[] {
    const state = this.#state;
    if (state.kind !== "ready") return [];
    const before = readModels(state.assistant);
    return (["main", "backup"] as const).filter((slot) => !sameModel(before[slot], state.draft[slot]));
  }

  #slot(): Slot {
    return (this.#list.selected()?.id ?? "main") as Slot;
  }

  #rows(state: State & { kind: "ready" }): Row[] {
    const changes = this.#changes();
    return (["main", "backup"] as const).map((slot) => ({
      id: slot,
      label: LABELS[slot],
      detail: slot === "main" && !state.draft.main ? "Telnyx default" : modelName(state.draft[slot]),
      tag: changes.includes(slot) ? { text: "●", tone: "warning" as const } : undefined,
    }));
  }
}
