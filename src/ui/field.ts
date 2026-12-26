import { decodePrintableKey, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { ThemeLike } from "./kit.ts";

const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";
const CONTROL = /[\u0000-\u001f\u007f]/;

export interface FieldOptions {
  label: string;
  value?: string;
  placeholder?: string;
  /** Show bullets and the last four characters, for API keys. */
  secret?: boolean;
  /** An error for the current value, or undefined when it is valid. */
  validate?: (value: string) => string | undefined;
  /** A note under a valid value, such as the formatted number. */
  preview?: (value: string) => string | undefined;
}

/** A one-line text field. Single keys, bracketed paste, and plain multi-character paste all insert text. */
export class TextField {
  value: string;
  readonly options: FieldOptions;

  constructor(options: FieldOptions) {
    this.options = options;
    this.value = options.value ?? "";
  }

  /** Returns true when `data` changed the value. */
  handle(data: string): boolean {
    if (data.includes(PASTE_START)) {
      this.insert(data.replaceAll(PASTE_START, "").replaceAll(PASTE_END, ""));
      return true;
    }
    if (matchesKey(data, "backspace")) {
      this.value = Array.from(this.value).slice(0, -1).join("");
      return true;
    }
    if (matchesKey(data, "ctrl+u")) {
      this.value = "";
      return true;
    }
    const printable = decodePrintableKey(data);
    if (printable !== undefined) {
      this.value += printable;
      return true;
    }
    if (data.length > 0 && !CONTROL.test(data)) {
      this.insert(data);
      return true;
    }
    return false;
  }

  error(): string | undefined {
    return this.options.validate?.(this.value.trim());
  }

  isValid(): boolean {
    return this.error() === undefined;
  }

  /** Two lines: the label with its status, then the value. */
  render(theme: ThemeLike, focused: boolean, width: number): string[] {
    const trimmed = this.value.trim();
    const error = trimmed ? this.error() : undefined;
    const preview = !error && trimmed ? this.options.preview?.(trimmed) : undefined;
    const status = error ? theme.fg("error", `  ${error}`) : preview ? theme.fg("success", `  ${preview}`) : "";
    const label = theme.fg(focused ? "accent" : "muted", this.options.label) + status;

    const shown = this.options.secret ? mask(this.value) : this.value;
    const cursor = focused ? theme.fg("accent", "▏") : "";
    const room = Math.max(4, width - 4);
    let text = shown ? tail(shown, room) : theme.fg("dim", this.options.placeholder ?? "");
    if (!shown && !focused) text = theme.fg("dim", "—");
    const prompt = focused ? theme.fg("accent", "› ") : "  ";
    return [truncateToWidth(label, width, "…"), truncateToWidth(`${prompt}${text}${cursor}`, width, "…")];
  }

  private insert(text: string): void {
    const clean = Array.from(text)
      .filter((char) => !CONTROL.test(char))
      .join("");
    this.value += clean;
  }
}

function mask(value: string): string {
  const chars = Array.from(value);
  if (chars.length <= 4) return "•".repeat(chars.length);
  return "•".repeat(Math.min(24, chars.length - 4)) + chars.slice(-4).join("");
}

/** The end of the text that fits, so the cursor end stays visible. */
function tail(text: string, room: number): string {
  if (visibleWidth(text) <= room) return text;
  const chars = Array.from(text);
  let shown = "";
  for (let index = chars.length - 1; index >= 0 && visibleWidth(shown) < room - 1; index--) {
    shown = (chars[index] ?? "") + shown;
  }
  return `…${shown}`;
}
