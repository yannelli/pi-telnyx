import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { hyperlink } from "./compat.ts";

/** The theme tokens pi-telnyx draws with. Every pi theme defines them. */
export type Tone =
  | "accent"
  | "muted"
  | "dim"
  | "success"
  | "warning"
  | "error"
  | "text"
  | "border"
  | "borderAccent"
  | "borderMuted"
  | "toolTitle";

/** The part of pi's Theme the UI uses, so tests can pass a plain object. */
export interface ThemeLike {
  fg(color: Tone, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
}

/** The selection keybindings of pi's KeybindingsManager, which respect the user's keybindings.json. */
export interface KeysLike {
  matches(data: string, id: "tui.select.up" | "tui.select.down" | "tui.select.confirm" | "tui.select.cancel"): boolean;
}

export type Hint = readonly [key: string, label: string];

export interface CardOptions {
  title: string;
  /** Right side of the top border, such as a status badge. */
  right?: string;
  body: readonly string[];
  hints?: readonly Hint[];
  focused?: boolean;
}

export const MAX_CARD_WIDTH = 92;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const BARS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

/** A rounded card that never exceeds `width` columns. */
export function card(theme: ThemeLike, width: number, options: CardOptions): string[] {
  const total = Math.min(width, MAX_CARD_WIDTH);
  if (total < 12) return options.body.map((line) => truncateToWidth(line, Math.max(1, width), "…"));
  const inner = total - 4;
  const edge = (text: string) => theme.fg(options.focused === false ? "border" : "borderAccent", text);

  const title = truncateToWidth(theme.bold(theme.fg("accent", options.title)), Math.max(1, inner - 2), "…");
  const room = inner - visibleWidth(title) - 4;
  const right = options.right && room >= 3 ? truncateToWidth(options.right, room, "…") : "";
  const rightPart = right ? ` ${right} ` : "";
  // "╭─ " + title + " " + fill + rightPart + "─╮"
  const topFill = Math.max(0, total - 6 - visibleWidth(title) - visibleWidth(rightPart));
  const lines = [`${edge("╭─ ")}${title}${edge(` ${"─".repeat(topFill)}`)}${rightPart}${edge("─╮")}`];

  for (const line of options.body) {
    lines.push(`${edge("│")} ${truncateToWidth(line, inner, "…", true)} ${edge("│")}`);
  }

  const hints = options.hints && options.hints.length > 0 ? truncateToWidth(hintBar(theme, options.hints), inner - 2, "…") : "";
  if (hints) {
    const fill = Math.max(0, total - 5 - visibleWidth(hints));
    lines.push(`${edge("╰─ ")}${hints}${edge(` ${"─".repeat(fill)}╯`)}`);
  } else {
    lines.push(edge(`╰${"─".repeat(total - 2)}╯`));
  }
  return lines;
}

export function hintBar(theme: ThemeLike, hints: readonly Hint[]): string {
  return hints.map(([key, label]) => `${theme.fg("accent", key)} ${theme.fg("dim", label)}`).join(theme.fg("dim", " · "));
}

export function ok(theme: ThemeLike): string {
  return theme.fg("success", "✓");
}

export function bad(theme: ThemeLike): string {
  return theme.fg("error", "✕");
}

export function warn(theme: ThemeLike): string {
  return theme.fg("warning", "!");
}

export function pending(theme: ThemeLike): string {
  return theme.fg("dim", "○");
}

export function spinner(theme: ThemeLike, tick: number): string {
  return theme.fg("accent", SPINNER[Math.abs(tick) % SPINNER.length] ?? "·");
}

/** A moving bar graph that reads as a live voice line. */
export function waveform(theme: ThemeLike, tick: number, bars = 8): string {
  let text = "";
  for (let index = 0; index < bars; index++) {
    const wave = (Math.sin(tick * 0.6 + index * 0.9) + Math.sin(tick * 0.37 + index * 1.7)) / 2;
    const level = Math.round(((wave + 1) / 2) * (BARS.length - 1));
    text += BARS[Math.min(BARS.length - 1, Math.max(0, level))];
  }
  return theme.fg("success", text);
}

/** Filled and empty dots for a step counter, such as ●●●○○. */
export function steps(theme: ThemeLike, current: number, total: number): string {
  return theme.fg("accent", "●".repeat(current)) + theme.fg("dim", "○".repeat(Math.max(0, total - current)));
}

/** A label column padded to `width` columns, then the value. */
export function row(theme: ThemeLike, mark: string, label: string, value: string, width = 14): string {
  return `${mark} ${pad(theme.fg("muted", label), width)} ${value}`;
}

export function pad(text: string, width: number): string {
  const gap = width - visibleWidth(text);
  return gap > 0 ? text + " ".repeat(gap) : text;
}

/** An OSC 8 link. Terminals without OSC 8 show the text alone. */
export function link(text: string, url: string): string {
  return hyperlink(text, url);
}

/** Word-wraps plain text to `width` columns. Styled text should be wrapped before styling. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (current && visibleWidth(current) + 1 + visibleWidth(word) > width) {
        lines.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    lines.push(current);
  }
  return lines;
}

export function elapsed(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/** pi's PI_REDUCED_MOTION=1: draw spinners and the waveform still. */
export function reducedMotion(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PI_REDUCED_MOTION === "1";
}
