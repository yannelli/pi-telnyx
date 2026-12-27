import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { singleLine } from "./compat.ts";
import { pad, type KeysLike, type ThemeLike, type Tone } from "./kit.ts";

export interface Row {
  id: string;
  label: string;
  /** Muted text after the label. */
  detail?: string;
  /** Printed above the row, where a group starts. */
  heading?: string;
  tag?: { text: string; tone: Tone };
}

export type ListEvent = "select" | "move";

/** A keyboard list with a cursor, a label column, and scroll markers. */
export class ListView {
  rows: Row[];
  index = 0;
  readonly maxVisible: number;

  constructor(rows: Row[], maxVisible = 8) {
    this.rows = rows;
    this.maxVisible = maxVisible;
  }

  /**
   * Replaces the rows and keeps the cursor on `selectId`, or on the row it was on. When that row is gone,
   * the cursor goes to `fallbackId`, so a vanished row never leaves the cursor on a different action.
   */
  setRows(rows: Row[], selectId?: string, fallbackId?: string): void {
    const keep = selectId ?? this.selected()?.id;
    this.rows = rows;
    const found = keep === undefined ? -1 : rows.findIndex((item) => item.id === keep);
    const fallback = fallbackId === undefined ? -1 : rows.findIndex((item) => item.id === fallbackId);
    this.index = found >= 0 ? found : fallback >= 0 ? fallback : Math.min(this.index, Math.max(0, rows.length - 1));
  }

  select(id: string): void {
    const found = this.rows.findIndex((item) => item.id === id);
    if (found >= 0) this.index = found;
  }

  selected(): Row | undefined {
    return this.rows[this.index];
  }

  handle(data: string, keys: KeysLike): ListEvent | undefined {
    if (this.rows.length === 0) return undefined;
    if (keys.matches(data, "tui.select.up")) {
      this.index = (this.index - 1 + this.rows.length) % this.rows.length;
      return "move";
    }
    if (keys.matches(data, "tui.select.down")) {
      this.index = (this.index + 1) % this.rows.length;
      return "move";
    }
    if (keys.matches(data, "tui.select.confirm")) return "select";
    return undefined;
  }

  render(theme: ThemeLike, width: number): string[] {
    if (this.rows.length === 0) return [];
    const half = Math.floor(this.maxVisible / 2);
    const start = Math.max(0, Math.min(this.index - half, this.rows.length - this.maxVisible));
    const end = Math.min(this.rows.length, start + this.maxVisible);
    const labelWidth = Math.min(30, Math.max(...this.rows.map((item) => visibleWidth(singleLine(item.label)))));
    const lines: string[] = [];
    if (start > 0) lines.push(theme.fg("dim", `  ↑ ${start} more`));
    for (let position = start; position < end; position++) {
      const item = this.rows[position];
      if (!item) continue;
      if (item.heading) lines.push(...(position > start ? [""] : []), theme.fg("accent", item.heading));
      const chosen = position === this.index;
      const cursor = chosen ? theme.fg("accent", "▸ ") : "  ";
      const text = singleLine(item.label);
      const label = chosen ? theme.bold(theme.fg("text", text)) : text;
      const detail = item.detail ? `  ${theme.fg("muted", singleLine(item.detail))}` : "";
      const tag = item.tag ? `  ${theme.fg(item.tag.tone, item.tag.text)}` : "";
      lines.push(truncateToWidth(`${cursor}${pad(label, labelWidth)}${detail}${tag}`, width, "…"));
    }
    if (end < this.rows.length) lines.push(theme.fg("dim", `  ↓ ${this.rows.length - end} more`));
    return lines;
  }
}
