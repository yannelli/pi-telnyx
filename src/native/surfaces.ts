import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import type { Peer } from "./rpc.ts";

interface Surface {
  lines: string[];
  tui?: TUI;
  done?: () => void;
}

/** Keep pi's synchronous render callbacks local. The binary pushes new rows over stdio. */
export class Surfaces {
  readonly #open = new Map<string, Surface>();
  readonly #ui: ExtensionUIContext;
  readonly #peer: Peer;

  constructor(ui: ExtensionUIContext, peer: Peer) {
    this.#ui = ui;
    this.#peer = peer;
  }

  #view(surface: string, panel: Surface, tui: TUI): Component {
    panel.tui = tui;
    let width = 0;
    return {
      render: (size) => {
        if (width !== size) this.#peer.notify("ui.resize", { surface, width: size });
        width = size;
        return panel.lines.map((line) => truncateToWidth(line, size));
      },
      invalidate() {},
      handleInput: panel.done ? (data) => this.#peer.notify("ui.key", { surface, data }) : undefined,
    };
  }

  async custom(surface: string, lines: string[]): Promise<{ result: null }> {
    const panel: Surface = { lines };
    this.#open.set(surface, panel);
    try {
      await this.#ui.custom<void>((tui, _theme, _keys, done) => {
        panel.done = done;
        if (!this.#open.has(surface)) done();
        return this.#view(surface, panel, tui);
      });
      return { result: null };
    } finally {
      this.#open.delete(surface);
    }
  }

  widget(key: string, lines: string[] | null): void {
    const surface = `widget:${key}`;
    if (!lines) {
      this.#open.delete(surface);
      this.#ui.setWidget(key, undefined);
      return;
    }
    const panel: Surface = { lines };
    this.#open.set(surface, panel);
    this.#ui.setWidget(key, (tui) => this.#view(surface, panel, tui));
  }

  update(surface: string, lines: string[]): void {
    const panel = this.#open.get(surface);
    if (!panel) return;
    panel.lines = lines;
    panel.tui?.requestRender();
  }

  close(surface: string): void {
    const panel = this.#open.get(surface);
    this.#open.delete(surface);
    panel?.done?.();
  }

  dispose(): void {
    for (const id of this.#open.keys()) {
      if (id.startsWith("widget:")) this.widget(id.slice(7), null);
      else this.close(id);
    }
  }
}
