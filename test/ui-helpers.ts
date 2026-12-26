import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { KeysLike, ThemeLike } from "../src/ui/kit.ts";

/** Raw terminal input for the keys the UI reads. */
export const KEY = {
  up: "\u001b[A",
  down: "\u001b[B",
  right: "\u001b[C",
  left: "\u001b[D",
  enter: "\r",
  escape: "\u001b",
  tab: "\t",
  shiftTab: "\u001b[Z",
  backspace: "\u007f",
  ctrlU: "\u0015",
} as const;

/** Unstyled output, so tests compare plain text. */
export const plainTheme: ThemeLike = {
  fg: (_color, text) => text,
  bold: (text) => text,
  italic: (text) => text,
};

/** pi's default selection keys. */
export const keys: KeysLike = {
  matches(data, id) {
    if (id === "tui.select.up") return data === KEY.up;
    if (id === "tui.select.down") return data === KEY.down;
    if (id === "tui.select.confirm") return data === KEY.enter;
    return data === KEY.escape || data === "\u0003";
  },
};

export const renderer = { requestRender() {} };

export function text(lines: readonly string[]): string {
  return lines.map((line) => stripTerminalSequences(line)).join("\n");
}

export function widest(lines: readonly string[]): number {
  return Math.max(...lines.map((line) => visibleWidth(line)));
}

export function type(target: { handleInput(data: string): void }, value: string): void {
  for (const char of value) target.handleInput(char);
}

export async function flush(): Promise<void> {
  for (let index = 0; index < 6; index++) await new Promise((resolve) => setImmediate(resolve));
}
