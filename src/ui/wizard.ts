import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import type { CallConfig } from "../config.ts";
import { parseE164 } from "../phone.ts";
import { agentAppId, readiness, type AgentChoice, type SetupChoices, type SetupPlan, type SetupService, type TaskId, type TaskState } from "../setup-core.ts";
import type { Assistant } from "../telnyx.ts";
import type { TextField } from "./field.ts";
import { MAX_CARD_WIDTH, card, reducedMotion, steps, type KeysLike, type ThemeLike } from "./kit.ts";
import { ListView } from "./list.ts";
import { CREATE_ID, agentRows, keyField, numberRows, youFields } from "./wizard-data.ts";
import { NUMBERED_STEPS, stepBody, stepHints, stepTitle, type Step } from "./wizard-view.ts";

export interface WizardInput {
  config: CallConfig;
  /** TELNYX_API_KEY, when set. The wizard then never asks for a key. */
  envKey?: string;
  savedKey?: string;
  service: SetupService;
}

export interface WizardResult {
  /** The saved config, or undefined when the user left before the end. */
  config?: CallConfig;
  testCall: boolean;
  /** The user wants to pick the voice next. */
  chooseVoice?: boolean;
}

export interface Renderer {
  requestRender(): void;
}

/** Guided setup: key, the user, the voice agent, the caller ID, a review, then the changes. */
export class SetupWizard {
  readonly #input: WizardInput;
  readonly #tui: Renderer;
  readonly #theme: ThemeLike;
  readonly #keys: KeysLike;
  readonly #done: (result: WizardResult) => void;
  #step: Step = "welcome";
  #tick = 0;
  #timer: ReturnType<typeof setInterval> | undefined;
  #busy: string | undefined;
  #error: string | undefined;
  #applying = false;
  #finished = false;
  #generation = 0;
  #abort: AbortController | undefined;
  readonly #keyField: TextField;
  readonly #youFields: TextField[];
  #focus = 0;
  #choices: SetupChoices | undefined;
  #apiKey: SetupPlan["apiKey"] = { key: "", source: "file" };
  readonly #agentList = new ListView([], 7);
  #agentNote: string | undefined;
  #agent: AgentChoice = { kind: "create" };
  readonly #numberList = new ListView([], 7);
  #plan: SetupPlan | undefined;
  /** The voice agent a failed apply created. */
  #reusable: Assistant | undefined;
  readonly #tasks = new Map<TaskId, TaskState>();
  #saved: CallConfig | undefined;

  constructor(input: WizardInput, tui: Renderer, theme: ThemeLike, keys: KeysLike, done: (result: WizardResult) => void) {
    this.#input = input;
    this.#tui = tui;
    this.#theme = theme;
    this.#keys = keys;
    this.#done = done;
    this.#keyField = keyField(input.savedKey);
    this.#youFields = youFields(input.config);
  }

  render(width: number): string[] {
    const theme = this.#theme;
    const position = NUMBERED_STEPS.indexOf(this.#step);
    const right =
      position >= 0
        ? `${steps(theme, position + 1, NUMBERED_STEPS.length)} ${theme.fg("dim", `${position + 1}/${NUMBERED_STEPS.length}`)}`
        : this.#step === "done"
          ? theme.fg("success", "✓ done")
          : undefined;
    const view = {
      step: this.#step,
      tick: this.#tick,
      busy: this.#busy,
      error: this.#error,
      envKey: this.#input.envKey !== undefined,
      keyField: this.#keyField,
      youFields: this.#youFields,
      focus: this.#focus,
      agentList: this.#agentList,
      agentNote: this.#agentNote,
      numberList: this.#numberList,
      hasNumbers: (this.#choices?.numbers.length ?? 0) > 0,
      plan: this.#plan,
      tasks: this.#tasks,
    };
    const inner = Math.max(8, Math.min(width, MAX_CARD_WIDTH) - 4);
    return card(theme, width, { title: `pi-telnyx · ${stepTitle(this.#step)}`, right, body: stepBody(view, theme, inner), hints: stepHints(view) });
  }

  invalidate(): void {}

  dispose(): void {
    this.#animate(false);
    this.#abort?.abort();
  }

  handleInput(data: string): void {
    const back = matchesKey(data, "escape");
    const enter = matchesKey(data, "enter");
    if (this.#busy) {
      if (back) this.#cancelBusy();
    } else if (this.#applying) {
      return;
    } else if (matchesKey(data, "ctrl+c")) {
      this.#finish(false);
    } else {
      this.#onKey(data, enter, back);
    }
    this.#tui.requestRender();
  }

  #onKey(data: string, enter: boolean, back: boolean): void {
    switch (this.#step) {
      case "welcome":
        if (enter) this.#go("key");
        else if (back) this.#finish(false);
        return;
      case "key":
        if (back) this.#go("welcome");
        else if (enter) void this.#connect();
        else if (!this.#input.envKey && this.#keyField.handle(data)) this.#error = undefined;
        return;
      case "you":
        return this.#onYou(data, enter, back);
      case "agent":
        return this.#onAgent(data, back);
      case "number":
        if (back) this.#go("agent");
        else if (this.#numberList.handle(data, this.#keys) === "select") this.#review();
        return;
      case "review":
        if (back) this.#go("number");
        else if (enter) void this.#apply();
        return;
      case "apply":
        if (back) this.#go("review");
        else if (enter) void this.#apply();
        return;
      case "done":
        if (enter || back) this.#finish(enter);
        else if (matchesKey(data, "v")) this.#finish(false, true);
        return;
    }
  }

  #onYou(data: string, enter: boolean, back: boolean): void {
    const count = this.#youFields.length;
    if (back) return this.#go("key");
    if (matchesKey(data, "tab") || matchesKey(data, "down")) {
      this.#focus = (this.#focus + 1) % count;
    } else if (matchesKey(data, "shift+tab") || matchesKey(data, "up")) {
      this.#focus = (this.#focus + count - 1) % count;
    } else if (enter) {
      const current = this.#youFields[this.#focus];
      const invalid = this.#youFields.findIndex((field) => !field.isValid());
      if (invalid === -1) return this.#go("agent");
      if (current?.isValid() && this.#focus < count - 1) {
        this.#focus++;
        this.#error = undefined;
      } else {
        this.#focus = invalid;
        this.#error = this.#youFields[invalid]?.error();
      }
    } else if (this.#youFields[this.#focus]?.handle(data)) {
      this.#error = undefined;
    }
  }

  #onAgent(data: string, back: boolean): void {
    if (this.#agentNote) {
      if (matchesKey(data, "enter")) this.#toNumbers();
      else if (back) this.#agentNote = undefined;
      return;
    }
    if (back) return this.#go("you");
    if (this.#agentList.handle(data, this.#keys) !== "select") return;
    const id = this.#agentList.selected()?.id;
    if (id === CREATE_ID) {
      this.#agent = { kind: "create" };
      return this.#toNumbers();
    }
    const assistant = this.#choices?.assistants.find((item) => item.id === id);
    if (!assistant) return;
    const state = readiness(assistant);
    if (state === "no-line") {
      this.#error = `"${assistant.name}" has no phone line. Turn on telephony for it in the Telnyx portal, or pick another.`;
      return;
    }
    this.#agent = { kind: "existing", assistant };
    if (state === "update") {
      this.#agentNote = `pi will replace the instructions and greeting of "${assistant.name}" with its call script. Its voice, model, and tools stay.`;
      return;
    }
    this.#toNumbers();
  }

  async #connect(): Promise<void> {
    const envKey = this.#input.envKey;
    const key = envKey ?? this.#keyField.value.trim();
    if (!envKey) {
      const problem = this.#keyField.error();
      if (problem) {
        this.#error = problem;
        return;
      }
    }
    const generation = ++this.#generation;
    this.#abort = new AbortController();
    this.#setBusy("Checking your key with Telnyx…");
    try {
      const choices = await this.#input.service.connect(key, this.#abort.signal);
      if (generation !== this.#generation) return;
      this.#choices = choices;
      this.#apiKey = { key, source: envKey ? "env" : "file" };
      this.#fillAgents();
      this.#setBusy(undefined);
      this.#go("you");
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#setBusy(undefined);
      this.#error = (error as Error).message;
    } finally {
      this.#tui.requestRender();
    }
  }

  #fillAgents(): void {
    const { rows, selected } = agentRows(this.#choices?.assistants ?? [], this.#input.config.assistantId);
    this.#agentList.setRows(rows, selected);
  }

  #toNumbers(): void {
    const { rows, selected } = numberRows(this.#choices?.numbers ?? [], agentAppId(this.#agent), this.#input.config.from);
    this.#numberList.setRows(rows, selected);
    this.#go("number");
  }

  #review(): void {
    const number = this.#choices?.numbers.find((item) => item.id === this.#numberList.selected()?.id);
    const [name, phone, agentName] = this.#youFields.map((field) => field.value.trim());
    const ownerNumber = parseE164(phone ?? "");
    if (!number || !name || !ownerNumber || !agentName) return;
    this.#plan = { apiKey: this.#apiKey, owner: { name, number: ownerNumber }, agentName, agent: this.#agent, number };
    this.#go("review");
  }

  async #apply(): Promise<void> {
    const plan = this.#plan;
    if (!plan) return;
    // A voice agent made by a failed attempt stands in for "create", so a retry never makes a second one.
    if (this.#reusable && plan.agent.kind === "create") plan.agent = { kind: "existing", assistant: this.#reusable };
    this.#tasks.clear();
    this.#go("apply");
    this.#applying = true;
    this.#animate(true);
    try {
      this.#saved = await this.#input.service.apply(plan, this.#input.config, {
        task: (id, state) => {
          this.#tasks.set(id, state);
          this.#tui.requestRender();
        },
        agentReady: (assistant) => {
          if (plan.agent.kind === "create") this.#reusable = assistant;
        },
      });
      this.#applying = false;
      this.#go("done");
    } catch (error) {
      this.#applying = false;
      this.#error = (error as Error).message;
    } finally {
      this.#animate(this.#busy !== undefined);
      this.#tui.requestRender();
    }
  }

  #go(step: Step): void {
    this.#step = step;
    this.#error = undefined;
    this.#agentNote = undefined;
  }

  #setBusy(label: string | undefined): void {
    this.#busy = label;
    this.#animate(label !== undefined || this.#applying);
  }

  #cancelBusy(): void {
    this.#generation++;
    this.#abort?.abort();
    this.#setBusy(undefined);
  }

  #animate(on: boolean): void {
    if (on && !this.#timer && !reducedMotion()) {
      this.#timer = setInterval(() => {
        this.#tick++;
        this.#tui.requestRender();
      }, 90);
      (this.#timer as { unref?: () => void }).unref?.();
    } else if (!on && this.#timer) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  #finish(testCall: boolean, chooseVoice = false): void {
    if (this.#finished) return;
    this.#finished = true;
    this.dispose();
    this.#done({ config: this.#saved, testCall: testCall && this.#saved !== undefined, chooseVoice });
  }
}

export function openSetupWizard(ui: ExtensionCommandContext["ui"], input: WizardInput): Promise<WizardResult> {
  return ui.custom<WizardResult>((tui, theme, keybindings, done) => new SetupWizard(input, tui, theme, keybindings, done), {
    blocked: { kind: "question", message: "Telnyx setup" },
  });
}
