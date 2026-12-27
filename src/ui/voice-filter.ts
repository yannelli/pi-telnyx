import { matchesKey } from "@earendil-works/pi-tui";
import type { Voice } from "../telnyx.ts";
import { FACETS, facetChoices, matchesFilter, type Facet, type VoiceFilter } from "../voice-filters.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";
import { PickScreen } from "./pick.ts";

const LABELS: Record<Facet, string> = { language: "Language", gender: "Gender", age: "Age", provider: "Provider" };
const ANY = "any";

/** Narrows the voice list. It edits the picker's filter in place, so going back shows the result. */
export class VoiceFilterScreen implements Screen {
  readonly title = "Filter voices";
  readonly #context: ScreenContext;
  readonly #voices: readonly Voice[];
  readonly #filter: VoiceFilter;
  readonly #list = new ListView([], 6);

  constructor(context: ScreenContext, voices: readonly Voice[], filter: VoiceFilter) {
    this.#context = context;
    this.#voices = voices;
    this.#filter = filter;
    this.#list.setRows(this.#rows());
  }

  right(): string {
    const count = this.#voices.filter((voice) => matchesFilter(voice, this.#filter)).length;
    return this.#context.theme.fg("accent", count === 1 ? "1 voice" : `${count} voices`);
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    this.#list.setRows(this.#rows());
    const lines = this.#list.render(theme, width);
    if (this.#facet() === "age") {
      lines.push("", ...wrap("Telnyx does not list ages. pi reads them from voice names that say one, such as Young or Elderly.", width).map((line) => theme.fg("muted", line)));
    }
    return lines;
  }

  hints(): Hint[] {
    const clear: Hint[] = FACETS.some((facet) => this.#filter[facet]) ? [["c", "clear"]] : [];
    return [["↑↓", "move"], ["←→", "change"], ["enter", "choose"], ...clear, ["esc", "show voices"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (matchesKey(data, "c")) {
      for (const facet of FACETS) delete this.#filter[facet];
      return undefined;
    }
    const facet = this.#facet();
    if (matchesKey(data, "left")) return this.#step(facet, -1);
    if (matchesKey(data, "right")) return this.#step(facet, 1);
    if (this.#list.handle(data, keys) === "select") return { kind: "push", screen: this.#choices(facet) };
    return undefined;
  }

  #facet(): Facet {
    return (this.#list.selected()?.id ?? "language") as Facet;
  }

  #step(facet: Facet, step: 1 | -1): undefined {
    const values = [ANY, ...facetChoices(this.#voices, this.#filter, facet).map((choice) => choice.value)];
    const at = Math.max(0, values.indexOf(this.#filter[facet] ?? ANY));
    this.#set(facet, values[(at + step + values.length) % values.length] as string);
  }

  #set(facet: Facet, value: string): void {
    if (value === ANY) delete this.#filter[facet];
    else this.#filter[facet] = value;
  }

  #choices(facet: Facet): Screen {
    return new PickScreen(this.#context, {
      title: LABELS[facet],
      placeholder: `a ${facet}`,
      selected: this.#filter[facet] ?? ANY,
      load: () => [
        { id: ANY, label: ANY },
        ...facetChoices(this.#voices, this.#filter, facet).map((choice) => ({ id: choice.value, label: choice.value, detail: String(choice.count) })),
      ],
      pick: (value) => {
        this.#set(facet, value);
        return { kind: "pop" };
      },
    });
  }

  #rows(): Row[] {
    return FACETS.map((facet) => ({ id: facet, label: LABELS[facet], detail: this.#filter[facet] ?? ANY }));
  }
}
