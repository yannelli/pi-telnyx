import { matchesKey } from "@earendil-works/pi-tui";
import type { CostData } from "../cost-service.ts";
import { callCost, describeCost, estimateCost, money, type CostEstimate } from "../costs.ts";
import { readModels, type ModelChoice } from "../models.ts";
import { describeReplyTime, secs, type SpeedTest } from "../reply-time.ts";
import type { Assistant, AssistantSettings } from "../telnyx.ts";
import { pad, wrap, type Hint } from "./kit.ts";
import type { ManagerPorts, Screen, ScreenContext, ScreenResult } from "./manager.ts";

const PRICES_URL = "telnyx.com/pricing/voice-ai-agents";

/** The usual length of a finished call, or five minutes before there are any. */
export function usualMinutes(ports: Pick<ManagerPorts, "calls">): number {
  const lengths = ports.calls.map((call) => call.record.durationSecs ?? 0).filter((length) => length > 0);
  return lengths.length === 0 ? 5 : lengths.reduce((sum, length) => sum + length, 0) / lengths.length / 60;
}

export function estimateFor(ports: ManagerPorts, data: CostData, settings: AssistantSettings, model: ModelChoice | undefined): CostEstimate {
  const { config } = ports;
  return estimateCost({ settings, model, tokenPrices: data.tokenPrices(model), prices: data.prices, detectsVoicemail: config.voicemail, to: config.owner.number });
}

/** The estimate under the voice and model settings. It follows the unsaved draft. */
export class CostLine {
  readonly #context: ScreenContext;
  readonly #ports: ManagerPorts;
  #data: CostData | undefined;

  constructor(context: ScreenContext) {
    this.#context = context;
    this.#ports = context.ports;
    this.#load();
  }

  /** After saving a model, since its provider may have a price list of its own. */
  reload(): void {
    this.#ports.costs?.forget();
    this.#load();
  }

  #load(): void {
    this.#ports.costs?.load().then(
      (data) => {
        this.#data = data;
        this.#context.render();
      },
      // The settings still work without prices. Cost and speed shows the error.
      () => undefined,
    );
  }

  render(settings: AssistantSettings, model: ModelChoice | undefined): string | undefined {
    return this.#data && describeCost(estimateFor(this.#ports, this.#data, settings, model), usualMinutes(this.#ports));
  }
}

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; assistant: Assistant; data: CostData };
type Test = { kind: "running" } | { kind: "done"; result: SpeedTest } | { kind: "error"; message: string };

/** What a call costs and how fast the voice agent replies with the saved settings. */
export class CostScreen implements Screen {
  readonly title = "Cost and speed";
  readonly #context: ScreenContext;
  #state: State = { kind: "loading" };
  #test: Test | undefined;

  constructor(context: ScreenContext) {
    this.#context = context;
    this.#load();
  }

  body(width: number): string[] {
    const { theme, ports } = this.#context;
    const muted = (text: string) => wrap(text, width).map((line) => theme.fg("muted", line));
    const state = this.#state;
    if (state.kind === "loading") return muted("Getting prices and call times from Telnyx…");
    if (state.kind === "error") return wrap(state.message, width).map((line) => theme.fg("error", line));

    const estimate = estimateFor(ports, state.data, state.assistant.settings, readModels(state.assistant).main);
    const minutes = Math.max(1, Math.ceil(usualMinutes(ports)));
    const total = (label: string, amount: string) => `${pad(theme.bold(label), 18)} ${theme.bold(theme.fg("accent", amount))}`;
    return [
      ...estimate.lines.map((line) => {
        const amount = line.amount === undefined ? "—" : `${money(line.amount)}${line.per === "call" ? " a call" : ""}`;
        return `${pad(theme.fg("muted", line.label), 18)} ${pad(amount, 14)} ${theme.fg("dim", line.note ?? "")}`.trimEnd();
      }),
      "",
      total("A minute", `about ${money(estimate.perMinute)}`),
      total(minutes === 1 ? "A 1-minute call" : `A ${minutes}-minute call`, `about ${money(callCost(estimate, minutes))}`),
      "",
      ...wrap(describeReplyTime(state.data.speeds, state.assistant.versionId), width),
      ...this.#testLines(width),
      "",
      ...muted(`An estimate from Telnyx's public prices, with whole minutes billed. Volume discounts and taxes are not in it. ${PRICES_URL}`),
    ];
  }

  hints(): Hint[] {
    if (this.#state.kind === "error") return [["enter", "try again"], ["esc", "back"]];
    return this.#state.kind === "ready" ? [["t", "test speed"], ["esc", "back"]] : [["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (this.#state.kind === "error" && keys.matches(data, "tui.select.confirm")) this.#load();
    if (this.#state.kind === "ready" && matchesKey(data, "t") && this.#test?.kind !== "running") this.#runTest(this.#state.assistant);
    return undefined;
  }

  #testLines(width: number): string[] {
    const { theme } = this.#context;
    const test = this.#test;
    if (!test) return [];
    if (test.kind === "running") return [theme.fg("accent", "Testing the model and the voice…")];
    if (test.kind === "error") return wrap(test.message, width).map((line) => theme.fg("error", line));
    const { modelMs, voiceMs } = test.result;
    return wrap(`Test from this computer: model ${secs(modelMs)} + voice ${secs(voiceMs)}. A call adds the wait for the end of their sentence.`, width);
  }

  #runTest(assistant: Assistant): void {
    const model = readModels(assistant).main;
    const voice = String(assistant.settings.voice_settings.voice ?? "");
    if (!model || model.baseUrl || !voice) {
      this.#test = { kind: "error", message: "The test works with a model on Telnyx and a chosen voice. Telnyx holds other providers' keys." };
      return;
    }
    this.#test = { kind: "running" };
    this.#context.ports.costs?.test(model.id, voice).then(
      (result) => this.#finishTest({ kind: "done", result }),
      (error: unknown) => this.#finishTest({ kind: "error", message: (error as Error).message }),
    );
  }

  #finishTest(test: Test): void {
    this.#test = test;
    this.#context.render();
  }

  #load(): void {
    this.#state = { kind: "loading" };
    const { costs, models } = this.#context.ports;
    if (!costs || !models) return;
    Promise.all([models.load(), costs.load()]).then(
      ([assistant, data]) => {
        this.#state = { kind: "ready", assistant, data };
        this.#context.render();
      },
      (error: unknown) => {
        this.#state = { kind: "error", message: (error as Error).message };
        this.#context.render();
      },
    );
  }
}
