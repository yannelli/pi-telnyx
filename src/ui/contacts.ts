import { matchesKey } from "@earendil-works/pi-tui";
import { formatNumber, parseE164 } from "../phone.ts";
import { TextField } from "./field.ts";
import { wrap, type Hint } from "./kit.ts";
import { ListView, type Row } from "./list.ts";
import type { Screen, ScreenContext, ScreenResult } from "./manager.ts";

const ADD_ID = "\u0000add";
const RESERVED = new Set(["me", "owner", "myself"]);

/** Saved contacts. pi calls them without a confirm dialog when confirmCalls is "unlisted". */
export class ContactsScreen implements Screen {
  readonly title = "Contacts";
  readonly #context: ScreenContext;
  readonly #list = new ListView([], 9);
  #armed: string | undefined;

  constructor(context: ScreenContext) {
    this.#context = context;
    this.resume();
  }

  resume(): void {
    const contacts = this.#context.ports.config.contacts;
    const rows: Row[] = [{ id: ADD_ID, label: "+ Add a contact" }];
    for (const name of Object.keys(contacts).sort((a, b) => a.localeCompare(b))) {
      rows.push({ id: name, label: name, detail: formatNumber(contacts[name] ?? "") });
    }
    this.#list.setRows(rows);
  }

  body(width: number): string[] {
    const { theme, ports } = this.#context;
    const intro =
      ports.config.confirmCalls === "unlisted"
        ? "pi calls these people without asking you first. Anyone else needs your OK."
        : "Ask pi to call someone by name, such as \"call Grace\".";
    const lines = [...wrap(intro, width).map((line) => theme.fg("muted", line)), "", ...this.#list.render(theme, width)];
    if (this.#armed) lines.push("", theme.fg("warning", `Press d again to delete ${this.#armed}.`));
    return lines;
  }

  hints(): Hint[] {
    return [["enter", "edit"], ["a", "add"], ["d", "delete"], ["esc", "back"]];
  }

  handle(data: string): ScreenResult | undefined {
    const { keys } = this.#context;
    if (keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    const selected = this.#list.selected()?.id;
    if (matchesKey(data, "a")) return { kind: "push", screen: new ContactForm(this.#context) };
    if (matchesKey(data, "d") && selected && selected !== ADD_ID) {
      if (this.#armed !== selected) {
        this.#armed = selected;
        return undefined;
      }
      this.#armed = undefined;
      this.#context.save((config) => {
        delete config.contacts[selected];
      }, `Deleted ${selected}.`);
      this.resume();
      return undefined;
    }
    this.#armed = undefined;
    if (this.#list.handle(data, keys) !== "select" || !selected) return undefined;
    return { kind: "push", screen: new ContactForm(this.#context, selected === ADD_ID ? undefined : selected) };
  }
}

/** Add or edit one contact. */
export class ContactForm implements Screen {
  readonly title: string;
  readonly #context: ScreenContext;
  readonly #original: string | undefined;
  readonly #fields: TextField[];
  #focus = 0;
  #error: string | undefined;

  constructor(context: ScreenContext, name?: string) {
    this.#context = context;
    this.#original = name;
    this.title = name ? `Edit ${name}` : "New contact";
    const contacts = context.ports.config.contacts;
    this.#fields = [
      new TextField({
        label: "Name",
        value: name,
        placeholder: "Grace",
        validate: (value) => {
          if (!value) return "Enter a name.";
          if (value.length > 30) return "Use 30 characters or fewer.";
          if (RESERVED.has(value.toLowerCase())) return `"${value}" means you. Pick another name.`;
          const clash = Object.keys(contacts).find((other) => other.toLowerCase() === value.toLowerCase() && other !== name);
          return clash ? `${clash} is already a contact.` : undefined;
        },
      }),
      new TextField({
        label: "Phone number",
        value: name && contacts[name] ? formatNumber(contacts[name] ?? "") : "",
        placeholder: "+1 555 987 0000",
        validate: (value) => (parseE164(value) ? undefined : "Use + and the country code."),
        preview: (value) => {
          const number = parseE164(value);
          return number ? `✓ ${formatNumber(number)}` : undefined;
        },
      }),
    ];
  }

  body(width: number): string[] {
    const { theme } = this.#context;
    const lines: string[] = [];
    this.#fields.forEach((field, index) => {
      if (index > 0) lines.push("");
      lines.push(...field.render(theme, index === this.#focus, width));
    });
    if (this.#error) lines.push("", theme.fg("error", `✕ ${this.#error}`));
    return lines;
  }

  hints(): Hint[] {
    return [["tab", "next field"], ["enter", "save"], ["esc", "cancel"]];
  }

  handle(data: string): ScreenResult | undefined {
    if (this.#context.keys.matches(data, "tui.select.cancel")) return { kind: "pop" };
    if (matchesKey(data, "tab") || matchesKey(data, "down") || matchesKey(data, "shift+tab") || matchesKey(data, "up")) {
      this.#focus = (this.#focus + 1) % this.#fields.length;
      return undefined;
    }
    if (matchesKey(data, "enter")) return this.#submit();
    if (this.#fields[this.#focus]?.handle(data)) this.#error = undefined;
    return undefined;
  }

  #submit(): ScreenResult | undefined {
    const invalid = this.#fields.findIndex((field) => !field.isValid());
    if (invalid >= 0) {
      this.#focus = invalid;
      this.#error = this.#fields[invalid]?.error();
      return undefined;
    }
    const name = this.#fields[0]?.value.trim() ?? "";
    const number = parseE164(this.#fields[1]?.value ?? "");
    if (!name || !number) return undefined;
    const original = this.#original;
    this.#context.save((config) => {
      if (original && original !== name) delete config.contacts[original];
      config.contacts[name] = number;
    }, `Saved ${name}.`);
    return { kind: "pop" };
  }
}
