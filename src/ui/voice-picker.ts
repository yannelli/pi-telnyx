import { matchesKey } from "@earendil-works/pi-tui";
import type { Voice } from "../telnyx.ts";
import type { VoiceService } from "../voice-service.ts";
import { voiceName } from "../voice-settings.ts";
import { TextField } from "./field.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

/** Pick a voice: type to search, Tab to hear it, Enter to use it. */
export class VoicePicker implements Screen {
  readonly title = "Voice";
  readonly #context: ScreenContext;
  readonly #service: VoiceService;
  readonly #choose: (voice: Voice) => void;
  readonly #search = new TextField({ label: "Search", placeholder: "a name, language, or provider" });
  readonly #list = new ListView([], 8);
  readonly #current: string;
  #voices: Voice[] | undefined;
  #error: string | undefined;
  #sample: { voice: string; stop: AbortController } | undefined;

  constructor(context: ScreenContext, service: VoiceService, current: string, choose: (voice: Voice) => void) {
    this.#context = context;
    this.#service = service;
    this.#current = current;
    this.#choose = choose;
    this.#load();
  }

  right(): string | undefined {
    return this.#voices && this.#context.theme.fg("dim", `${this.#list.rows.length} of ${this.#voices.length}`);
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    if (this.#error) return wrap(this.#error, width).map((line) => theme.fg("error", line));
    if (!this.#voices) return [theme.fg("muted", "Getting the voices from Telnyx…")];
    const lines = [...this.#search.render(theme, true, width), ""];
    if (this.#list.rows.length === 0) lines.push(theme.fg("muted", "No voices match."));
    else lines.push(...this.#list.render(theme, width));
    return lines;
  }

  hints(): Hint[] {
    if (this.#error) return [["enter", "try again"], ["esc", "back"]];
    return [["tab", this.#sample ? "stop" : "hear it"], ["enter", "use it"], ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (this.#error) {
      if (keys.matches(data, "tui.select.confirm")) this.#load();
      return undefined;
    }
    const selected = this.#voices?.find((voice) => voice.id === this.#list.selected()?.id);
    if (matchesKey(data, "tab")) {
      if (selected) this.#hear(selected);
      return undefined;
    }
    const event = this.#list.handle(data, keys);
    if (event === "select" && selected) {
      this.#choose(selected);
      return { kind: "pop" };
    }
    if (!event && this.#search.handle(data)) this.#filter();
    return undefined;
  }

  close(): void {
    this.#sample?.stop.abort();
  }

  #load(): void {
    this.#error = undefined;
    this.#service.voices().then(
      (voices) => {
        this.#voices = [...voices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
        this.#filter(this.#current);
        this.#context.render();
      },
      (error: unknown) => {
        this.#error = (error as Error).message;
        this.#context.render();
      },
    );
  }

  #filter(select?: string): void {
    const words = this.#search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (this.#voices ?? []).filter((voice) => {
      const about = `${voice.name} ${voice.id} ${voice.language ?? ""} ${voice.accent ?? ""} ${voice.gender ?? ""}`.toLowerCase().split(/[\s.·-]+/);
      return words.every((word) => about.some((part) => part.startsWith(word)));
    });
    this.#list.setRows(found.map((voice) => this.#row(voice)), select);
    if (!select) this.#list.index = 0;
  }

  #row(voice: Voice): Row {
    const model = voiceName(voice.id).split(" · ")[1] ?? voice.provider;
    return {
      id: voice.id,
      label: voice.name,
      detail: [model, voice.accent, voice.language, voice.gender?.toLowerCase()].filter(Boolean).join(" · "),
      tag: voice.id === this.#current ? { text: "in use", tone: "success" } : undefined,
    };
  }

  #hear(voice: Voice): void {
    const playing = this.#sample;
    playing?.stop.abort();
    this.#sample = undefined;
    if (playing?.voice === voice.id) return;
    const sample = { voice: voice.id, stop: new AbortController() };
    this.#sample = sample;
    this.#service
      .playSample(voice.id, sample.stop.signal)
      .catch((error: unknown) => {
        if (!sample.stop.signal.aborted) this.#context.flash((error as Error).message, "error");
      })
      .finally(() => {
        if (this.#sample === sample) this.#sample = undefined;
        this.#context.render();
      });
  }
}

/** English Telnyx Ultra voices first, then other Telnyx voices, then English from anyone else. */
function rank(voice: Voice): number {
  const english = /^en\b/i.test(voice.language ?? "");
  const telnyx = voice.provider.toLowerCase() === "telnyx";
  const ultra = voice.id.toLowerCase().startsWith("telnyx.ultra.");
  return (english ? 0 : 4) + (ultra ? 0 : telnyx ? 1 : 2);
}
