import { TextField } from "./field.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

export interface PickOptions {
  title: string;
  placeholder: string;
  /** Shown while the rows load. */
  loading?: string;
  load(): Promise<Row[]> | Row[];
  selected?: string;
  help?: string;
  /** A row for text that is not in the list, such as a model id Telnyx does not list. */
  typed?(text: string): Row | undefined;
  /** Shown in place of the rows when loading fails but text can still be typed. */
  failedHelp?(error: Error): string;
  pick(id: string): ScreenResult;
}

/** A searchable list: type to filter, Enter to pick. */
export class PickScreen implements Screen {
  readonly title: string;
  readonly #context: ScreenContext;
  readonly #options: PickOptions;
  readonly #search: TextField;
  readonly #list = new ListView([], 9);
  #rows: Row[] | undefined;
  #error: Error | undefined;

  constructor(context: ScreenContext, options: PickOptions) {
    this.title = options.title;
    this.#context = context;
    this.#options = options;
    this.#search = new TextField({ label: "Search", placeholder: options.placeholder });
    this.#load();
  }

  right(): string | undefined {
    return this.#rows && this.#context.theme.fg("dim", `${this.#list.rows.length} of ${this.#rows.length}`);
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    const muted = (text: string) => wrap(text, width).map((line) => theme.fg("muted", line));
    const error = this.#error;
    if (error && !this.#options.typed) return wrap(error.message, width).map((line) => theme.fg("error", line));
    if (!this.#rows && !error) return muted(this.#options.loading ?? "Loading…");
    const lines = [...this.#search.render(theme, true, width), ""];
    if (this.#list.rows.length > 0) lines.push(...this.#list.render(theme, width));
    else if (error) lines.push(...muted(this.#options.failedHelp?.(error) ?? error.message));
    else lines.push(theme.fg("muted", "No matches."));
    if (this.#options.help) lines.push("", ...muted(this.#options.help));
    return lines;
  }

  hints(): Hint[] {
    if (this.#error && !this.#options.typed) return [["enter", "try again"], ["esc", "back"]];
    return [["↑↓", "move"], ["enter", "use it"], ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (this.#error && !this.#options.typed) {
      if (keys.matches(data, "tui.select.confirm")) this.#load();
      return undefined;
    }
    const event = this.#list.handle(data, keys);
    const selected = this.#list.selected();
    if (event === "select" && selected) return this.#options.pick(selected.id);
    if (!event && this.#search.handle(data)) this.#filter();
    return undefined;
  }

  #load(): void {
    this.#error = undefined;
    const rows = this.#options.load();
    if (Array.isArray(rows)) return this.#show(rows);
    rows.then(
      (loaded) => {
        this.#show(loaded);
        this.#context.render();
      },
      (error: unknown) => {
        this.#error = error as Error;
        this.#filter();
        this.#context.render();
      },
    );
  }

  #show(rows: Row[]): void {
    this.#rows = rows;
    this.#filter(this.#options.selected);
  }

  #filter(select?: string): void {
    const text = this.#search.value.trim();
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = (this.#rows ?? []).filter((row) => {
      const about = `${row.label} ${row.id} ${row.detail ?? ""}`.toLowerCase();
      return words.every((word) => about.includes(word));
    });
    const typed = text && !rows.some((row) => row.id === text) ? this.#options.typed?.(text) : undefined;
    // Headings mark where a group starts in the full list, so a filtered list drops them.
    const shown = words.length > 0 ? rows.map((row) => ({ ...row, heading: undefined })) : rows;
    this.#list.setRows(typed ? [...shown, typed] : shown, select);
    if (!select) this.#list.index = 0;
  }
}
