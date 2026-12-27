import type { AssistantSettings } from "./shapes.ts";

export type Section = keyof AssistantSettings;
export type SettingGroup = "Voice" | "Sound" | "Recording" | "Conversation";

export interface Choice {
  value: unknown;
  label: string;
}

/** One row of /telnyx voice, bound to a field of the assistant in Telnyx. */
export interface VoiceSetting {
  id: string;
  group: SettingGroup;
  label: string;
  help: string;
  path: readonly [Section, ...string[]];
  /** What Telnyx uses when the field is unset. */
  fallback: unknown;
  /** Absent for settings with their own form: the voice and text fields. */
  choices?: readonly Choice[];
  /** Whether the setting does anything with the rest of the draft. */
  applies?(draft: AssistantSettings): boolean;
  /** Fields that must follow this one, run after a change. */
  after?(draft: AssistantSettings): void;
}

/** The field in a draft, or undefined when it is unset. */
export function read(draft: AssistantSettings, path: readonly [Section, ...string[]]): unknown {
  let value: unknown = draft;
  for (const key of path) value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  return value ?? undefined;
}

export function valueOf(draft: AssistantSettings, setting: VoiceSetting): unknown {
  return read(draft, setting.path) ?? setting.fallback;
}

export function write(draft: AssistantSettings, setting: VoiceSetting, value: unknown): void {
  let target: Record<string, unknown> = draft as unknown as Record<string, unknown>;
  for (const key of setting.path.slice(0, -1)) {
    const next = target[key];
    if (typeof next !== "object" || next === null || Array.isArray(next)) target[key] = {};
    target = target[key] as Record<string, unknown>;
  }
  const last = setting.path[setting.path.length - 1] as string;
  if (value === "" || value === null) delete target[last];
  else target[last] = structuredClone(value);
  setting.after?.(draft);
}

export function same(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

/** JSON with sorted keys, since Telnyx may return an object's fields in any order. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([x], [y]) => (x < y ? -1 : 1)))
      : item,
  ) ?? "";
}

/**
 * The body for POST /ai/assistants/{id}. A changed section goes back whole, so fields pi-telnyx does not show
 * keep their values however Telnyx merges it.
 */
export function settingsBody(before: AssistantSettings, draft: AssistantSettings): Partial<AssistantSettings> {
  const body: Partial<AssistantSettings> = {};
  for (const section of Object.keys(draft) as Section[]) {
    if (!same(before[section], draft[section])) body[section] = withoutNulls(draft[section]) as Record<string, unknown>;
  }
  return body;
}

/** Telnyx returns null for unset fields and rejects some of them when they come back. */
export function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null).map(([key, item]) => [key, withoutNulls(item)]));
}
