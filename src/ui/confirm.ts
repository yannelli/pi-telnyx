import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import type { CallBrief } from "../brief.ts";
import { describeTarget, type Target } from "../phone.ts";
import { TextField } from "./field.ts";
import { card, MAX_CARD_WIDTH, wrap, type Hint, type KeysLike, type ThemeLike } from "./kit.ts";

export type ConfirmChoice = { kind: "call" } | { kind: "save"; name: string } | { kind: "cancel" };

export interface ConfirmInput {
  target: Target;
  brief: CallBrief;
  contacts: Readonly<Record<string, string>>;
}

const LABEL = 8;

/** The card pi shows before it calls a number the user has not approved. */
export class CallConfirm {
  readonly #input: ConfirmInput;
  readonly #theme: ThemeLike;
  readonly #keys: KeysLike;
  readonly #done: (choice: ConfirmChoice) => void;
  readonly #name: TextField;
  #naming = false;
  #finished = false;

  constructor(input: ConfirmInput, theme: ThemeLike, keys: KeysLike, done: (choice: ConfirmChoice) => void) {
    this.#input = input;
    this.#theme = theme;
    this.#keys = keys;
    this.#done = done;
    this.#name = new TextField({
      label: "Save as",
      value: input.target.name,
      placeholder: "Grace",
      validate: (value) => {
        if (!value) return "Enter a name.";
        const clash = Object.keys(input.contacts).find((other) => other.toLowerCase() === value.toLowerCase());
        return clash ? `${clash} is already a contact.` : undefined;
      },
    });
  }

  render(width: number): string[] {
    const theme = this.#theme;
    const { target, brief } = this.#input;
    const inner = Math.max(8, Math.min(width, MAX_CARD_WIDTH) - 4);
    const text = Math.max(8, inner - LABEL);
    const labelled = (label: string, value: string): string[] =>
      wrap(value, text).map((line, index) => `${index === 0 ? theme.fg("muted", label.padEnd(LABEL)) : " ".repeat(LABEL)}${line}`);

    const body = [...labelled("About", brief.purpose), ...labelled("TLDR", brief.tldr)];
    brief.questions.forEach((question, index) => {
      wrap(question, text - 3).forEach((line, part) => {
        const label = index === 0 && part === 0 ? theme.fg("muted", "Ask".padEnd(LABEL)) : " ".repeat(LABEL);
        body.push(`${label}${part === 0 ? theme.fg("accent", `${index + 1}. `) : "   "}${line}`);
      });
    });
    body.push("");
    const note = target.listed
      ? "You asked pi to confirm every call."
      : "This number is not you or a contact. The call reaches a real person and costs money.";
    body.push(...wrap(note, inner).map((line) => theme.fg("muted", line)));
    if (this.#naming) {
      body.push("", ...this.#name.render(theme, true, inner));
      const error = this.#name.value.trim() ? this.#name.error() : undefined;
      if (error) body.push(theme.fg("error", `✕ ${error}`));
    }

    return card(theme, width, {
      title: `Call ${describeTarget(target)}?`,
      right: target.listed ? undefined : theme.fg("warning", "not in contacts"),
      body,
      hints: this.#hints(),
    });
  }

  invalidate(): void {}

  handleInput(data: string): void {
    if (this.#naming) {
      if (matchesKey(data, "escape")) this.#naming = false;
      else if (matchesKey(data, "enter")) {
        if (this.#name.isValid()) this.#finish({ kind: "save", name: this.#name.value.trim() });
      } else this.#name.handle(data);
      return;
    }
    if (this.#keys.matches(data, "tui.select.confirm") || matchesKey(data, "y")) this.#finish({ kind: "call" });
    else if (this.#keys.matches(data, "tui.select.cancel") || matchesKey(data, "n")) this.#finish({ kind: "cancel" });
    else if (matchesKey(data, "s") && !this.#input.target.listed) this.#naming = true;
  }

  cancel(): void {
    this.#finish({ kind: "cancel" });
  }

  #hints(): Hint[] {
    if (this.#naming) return [["enter", "save and call"], ["esc", "back"]];
    const hints: Hint[] = [["enter", "call"]];
    if (!this.#input.target.listed) hints.push(["s", "call and save contact"]);
    hints.push(["esc", "don't call"]);
    return hints;
  }

  #finish(choice: ConfirmChoice): void {
    if (this.#finished) return;
    this.#finished = true;
    this.#done(choice);
  }
}

/** Shows the card in the TUI, or a select in RPC mode. An aborted signal answers "cancel". */
export async function confirmCall(ctx: ExtensionContext, input: ConfirmInput, signal?: AbortSignal): Promise<ConfirmChoice> {
  if (ctx.mode !== "tui") {
    const call = "Call";
    const save = "Call and save as a contact";
    const options = input.target.listed ? [call, "Don't call"] : [call, save, "Don't call"];
    const choice = await ctx.ui.select(`Call ${describeTarget(input.target)}? ${input.brief.purpose}`, options, {
      signal,
      blockedKind: "permission",
    });
    if (choice === call) return { kind: "call" };
    if (choice !== save) return { kind: "cancel" };
    const entered = await ctx.ui.input("Save as", input.target.name ?? "Name", { signal });
    if (entered === undefined) return { kind: "cancel" };
    // An empty name still calls: the user chose to call, and the number stays unsaved.
    const name = entered.trim() || input.target.name;
    return name ? { kind: "save", name } : { kind: "call" };
  }
  return ctx.ui.custom<ConfirmChoice>(
    (tui, theme, keybindings, done) => {
      const component = new CallConfirm(input, theme, keybindings, done);
      if (signal?.aborted) component.cancel();
      else signal?.addEventListener("abort", () => component.cancel(), { once: true });
      return {
        render: (width: number) => component.render(width),
        invalidate: () => component.invalidate(),
        handleInput: (data: string) => {
          component.handleInput(data);
          tui.requestRender();
        },
      };
    },
    { blocked: { kind: "permission", message: `Call ${describeTarget(input.target)}?` } },
  );
}
