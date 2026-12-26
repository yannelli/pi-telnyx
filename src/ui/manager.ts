import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import type { CallConfig } from "../config.ts";
import type { CallEntry } from "../store.ts";
import { ContactsScreen } from "./contacts.ts";
import { HistoryScreen } from "./history.ts";
import { HomeScreen } from "./home.ts";
import { MAX_CARD_WIDTH, card, type Hint, type KeysLike, type ThemeLike, type Tone } from "./kit.ts";
import type { LiveCall } from "./live.ts";
import { SettingsScreen } from "./settings.ts";

/** What the manager asks the command to do after it closes. */
export type ManagerAction = { kind: "close" } | { kind: "setup" } | { kind: "test" } | { kind: "hangup"; callId: string };

/** A screen to open on top of home, for /telnyx contacts, history, and settings. */
export type InitialScreen = "contacts" | "history" | "settings";

export interface ManagerPorts {
  config: CallConfig;
  keySource: "env" | "file" | undefined;
  calls: CallEntry[];
  live(): LiveCall[];
  saveConfig(config: CallConfig): Promise<void>;
  clearHistory(): Promise<void>;
  /** Checks the voice agent against Telnyx. Resolves to a problem, or undefined when it is ready. */
  verify(): Promise<string | undefined>;
}

export interface ScreenContext {
  readonly ports: ManagerPorts;
  readonly theme: ThemeLike;
  readonly keys: KeysLike;
  /** Redraws after async work. */
  render(): void;
  /** A one-line notice under the body, for a few seconds. */
  flash(text: string, tone?: Tone): void;
  /** Saves the config and flashes the result. */
  save(change: (config: CallConfig) => void, message: string): void;
}

export type ScreenResult = { kind: "push"; screen: Screen } | { kind: "pop" } | { kind: "close"; action: ManagerAction };

export interface Screen {
  readonly title: string;
  right?(): string | undefined;
  body(width: number): string[];
  hints(): Hint[];
  handle(data: string): ScreenResult | undefined;
  /** Called when the screen above it pops, so it can refresh its rows. */
  resume?(): void;
}

export interface Renderer {
  requestRender(): void;
}

/** `/telnyx`: a stack of screens in one card, starting at home. */
export class Manager {
  readonly #stack: Screen[] = [];
  readonly #tui: Renderer;
  readonly #done: (action: ManagerAction) => void;
  readonly #context: ScreenContext;
  #notice: { text: string; tone: Tone } | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #liveTimer: ReturnType<typeof setInterval> | undefined;
  #closed = false;

  constructor(
    ports: ManagerPorts,
    tui: Renderer,
    theme: ThemeLike,
    keys: KeysLike,
    done: (action: ManagerAction) => void,
    initial?: InitialScreen,
  ) {
    this.#tui = tui;
    this.#done = done;
    this.#context = {
      ports,
      theme,
      keys,
      render: () => this.#tui.requestRender(),
      flash: (text, tone = "success") => this.#flash(text, tone),
      save: (change, message) => {
        change(ports.config);
        ports.saveConfig(ports.config).then(
          () => this.#flash(message, "success"),
          (error: unknown) => this.#flash(`Could not save: ${(error as Error).message}`, "error"),
        );
      },
    };
    this.#stack.push(new HomeScreen(this.#context));
    if (initial === "contacts") this.#stack.push(new ContactsScreen(this.#context));
    else if (initial === "history") this.#stack.push(new HistoryScreen(this.#context));
    else if (initial === "settings") this.#stack.push(new SettingsScreen(this.#context));
    // Live calls show a running clock.
    this.#liveTimer = setInterval(() => {
      if (ports.live().length > 0) this.#tui.requestRender();
    }, 1000);
    (this.#liveTimer as { unref?: () => void }).unref?.();
  }

  get screen(): Screen {
    return this.#stack[this.#stack.length - 1] as Screen;
  }

  render(width: number): string[] {
    const screen = this.screen;
    const theme = this.#context.theme;
    const inner = Math.max(8, Math.min(width, MAX_CARD_WIDTH) - 4);
    const body = screen.body(inner);
    if (this.#notice) body.push("", theme.fg(this.#notice.tone, this.#notice.text));
    const title = this.#stack.length > 1 ? `pi-telnyx › ${screen.title}` : "pi-telnyx";
    return card(theme, width, { title, right: screen.right?.(), body, hints: screen.hints() });
  }

  invalidate(): void {}

  handleInput(data: string): void {
    if (matchesKey(data, "ctrl+c")) return this.#close({ kind: "close" });
    const result = this.screen.handle(data);
    if (result?.kind === "push") {
      this.#stack.push(result.screen);
    } else if (result?.kind === "pop") {
      if (this.#stack.length === 1) return this.#close({ kind: "close" });
      this.#stack.pop();
      this.screen.resume?.();
    } else if (result?.kind === "close") {
      return this.#close(result.action);
    }
    this.#tui.requestRender();
  }

  dispose(): void {
    if (this.#liveTimer) clearInterval(this.#liveTimer);
    if (this.#noticeTimer) clearTimeout(this.#noticeTimer);
    this.#liveTimer = undefined;
    this.#noticeTimer = undefined;
  }

  #flash(text: string, tone: Tone): void {
    this.#notice = { text, tone };
    if (this.#noticeTimer) clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => {
      this.#notice = undefined;
      this.#tui.requestRender();
    }, 3500);
    (this.#noticeTimer as { unref?: () => void }).unref?.();
    this.#tui.requestRender();
  }

  #close(action: ManagerAction): void {
    if (this.#closed) return;
    this.#closed = true;
    this.dispose();
    this.#done(action);
  }
}

export function openManager(ui: ExtensionCommandContext["ui"], ports: ManagerPorts, initial?: InitialScreen): Promise<ManagerAction> {
  return ui.custom<ManagerAction>((tui, theme, keybindings, done) => new Manager(ports, tui, theme, keybindings, done, initial));
}
