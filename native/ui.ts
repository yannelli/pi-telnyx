import type { ExtensionUIContext, ExtensionUIDialogOptions, Theme } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS, type Component, type KeyId, type TUI } from "@earendil-works/pi-tui";
import type { ThemeLike } from "../src/ui/kit.ts";
import { notify, request, type Params } from "./rpc.ts";

interface Palette {
  fg: Record<string, string>;
  dim: string[];
}

let palette: Palette | undefined;
export const theme = {
  fg(color, text) {
    const open = palette?.fg[color];
    if (!open) return text;
    const dim = palette?.dim.includes(color);
    return `${open}${dim ? "\x1b[2m" : ""}${text}\x1b[39m${dim ? "\x1b[22m" : ""}`;
  },
  bold: (text) => `\x1b[1m${text}\x1b[22m`,
  italic: (text) => `\x1b[3m${text}\x1b[23m`,
} satisfies ThemeLike as Theme;

const keys = new KeybindingsManager(TUI_KEYBINDINGS);

export async function configureUI(): Promise<void> {
  const ids = ["tui.select.up", "tui.select.down", "tui.select.confirm", "tui.select.cancel"];
  const [colors, bindings] = await Promise.all([
    request<Palette>("ui.getTheme", {}),
    request<Record<string, string>>("keybindings.get", { ids }),
  ]);
  palette = colors;
  const overrides = Object.entries(bindings).map(([id, text]) =>
    [id, text ? text.replaceAll("option+", "alt+").split("/") as KeyId[] : []],
  );
  keys.setUserBindings(Object.fromEntries(overrides));
}

type View = Component & { dispose?(): void };
interface Surface {
  view: View;
  width: number;
}

const surfaces = new Map<string, Surface>();
let panelId = 0;

function redraw(surface: string): void {
  const current = surfaces.get(surface);
  if (current) notify("ui.update", { surface, lines: current.view.render(current.width) });
}

function renderer(surface: string): TUI {
  return { requestRender: () => redraw(surface) } as TUI;
}

function dispose(surface: string): void {
  const current = surfaces.get(surface);
  surfaces.delete(surface);
  current?.view.dispose?.();
}

export function handleUI(method: string, params: Params): void {
  if (method === "theme.changed") {
    palette = params.theme as Palette;
    for (const id of surfaces.keys()) redraw(id);
    return;
  }
  const id = String(params.surface);
  const current = surfaces.get(id);
  if (!current) return;
  if (method === "ui.key" && typeof params.data === "string") current.view.handleInput?.(params.data);
  if (method === "ui.closed") dispose(id);
  if (method === "ui.resize" && typeof params.width === "number" && params.width > 0) {
    current.width = params.width;
    redraw(id);
  }
}

type AppKeys = Parameters<Parameters<ExtensionUIContext["custom"]>[0]>[2];
type Panel<T> = (tui: TUI, theme: Theme, keys: AppKeys, done: (value: T) => void) => View | Promise<View>;

async function custom<T>(factory: Panel<T>): Promise<T> {
  const surface = `telnyx:${++panelId}`;
  // Keep the choice in the child. A host-closed panel is never permission to dial.
  let choice: { value: T } | undefined;
  const view = await factory(renderer(surface), theme, keys as AppKeys, (value) => {
    choice = { value };
    if (surfaces.has(surface)) {
      dispose(surface);
      notify("ui.close", { surface });
    }
  });
  surfaces.set(surface, { view, width: 80 });
  try {
    if (!choice) await request("ui.custom", { surface, lines: view.render(80) });
    if (!choice) throw new Error("The panel was closed.");
    return choice.value;
  } finally {
    dispose(surface);
  }
}

function setWidget(key: string, content: string[] | ((tui: TUI, theme: Theme) => View) | undefined): void {
  const surface = `widget:${key}`;
  dispose(surface);
  if (typeof content !== "function") {
    notify("ui.setWidget", { key, lines: content ?? null });
    return;
  }
  const view = content(renderer(surface), theme);
  surfaces.set(surface, { view, width: 80 });
  notify("ui.setWidget", { key, lines: view.render(80) });
}

async function dialog(method: string, params: Params, { signal, ...options }: ExtensionUIDialogOptions = {}): Promise<string | undefined> {
  return (await request<string | null>(method, { ...params, ...options }, signal)) ?? undefined;
}

export const ui: Pick<ExtensionUIContext, "notify" | "setStatus" | "select" | "input" | "confirm" | "custom" | "setWidget"> = {
  notify: (message, type) => notify("ui.notify", { message, type }),
  setStatus: (key, text) => notify("ui.setStatus", { key, text: text ?? null }),
  select: (title, options, opts) => dialog("ui.select", { title, options }, opts),
  input: (title, placeholder, opts) => dialog("ui.input", { title, placeholder }, opts),
  confirm: (title, message, { signal, ...opts } = {}) => request("ui.confirm", { title, message, ...opts }, signal),
  custom,
  setWidget,
};
