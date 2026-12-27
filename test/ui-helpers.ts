import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { Assistant } from "../src/telnyx.ts";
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

/** An assistant pi can brief, as setup would leave it. */
export function assistant(overrides: Partial<Assistant> = {}): Assistant {
  return {
    id: "assistant-1",
    name: "pi-telnyx voice agent",
    instructions: "{{call_instructions}}",
    greeting: "{{call_greeting}}",
    texmlAppId: "app-1",
    dynamicVariables: {},
    recordsCalls: false,
    settings: {
      voice_settings: { voice: "Telnyx.Ultra.Clara" },
      telephony_settings: {
        default_texml_app_id: "app-1",
        noise_suppression: "aicoustics",
        noise_suppression_config: { family: "quail", size: "vf", enhancement_level: 0.8 },
        recording_settings: { enabled: false },
        user_idle_timeout_secs: 40,
      },
      transcription: { model: "deepgram/flux", language: "en" },
      interruption_settings: {},
    },
    models: { model: "zai-org/GLM-5.3-Flash" },
    versionId: "version-1",
    toolNames: [],
    ...overrides,
  };
}
