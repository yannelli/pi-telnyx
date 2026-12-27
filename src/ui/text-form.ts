import { matchesKey } from "@earendil-works/pi-tui";
import { TextField, type FieldOptions } from "./field.ts";
import { wrap, type Hint } from "./kit.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

/** One text field on its own screen. Enter saves a valid value, then goes back or wherever the save says. */
export class TextForm implements Screen {
  readonly title: string;
  readonly #context: ScreenContext;
  readonly #field: TextField;
  readonly #help: string | undefined;
  readonly #save: (value: string) => ScreenResult | void;

  constructor(context: ScreenContext, title: string, options: FieldOptions & { help?: string }, save: (value: string) => ScreenResult | void) {
    this.title = title;
    this.#context = context;
    this.#field = new TextField(options);
    this.#help = options.help;
    this.#save = save;
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    const error = this.#field.error();
    const lines = this.#field.render(theme, true, width);
    if (error && this.#field.value.trim() === "") lines.push("", theme.fg("error", `✕ ${error}`));
    if (this.#help) lines.push("", ...wrap(this.#help, width).map((line) => theme.fg("muted", line)));
    return lines;
  }

  hints(): Hint[] {
    return [["enter", "save"], ["esc", "cancel"]];
  }

  handle(data: string): ScreenResult | undefined {
    if (this.#context.keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (!matchesKey(data, "enter")) {
      this.#field.handle(data);
      return undefined;
    }
    if (!this.#field.isValid()) return undefined;
    return this.#save(this.#field.value.trim()) ?? { kind: "pop" };
  }
}
