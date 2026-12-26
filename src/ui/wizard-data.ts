import { ASSISTANT_NAME } from "../assistant.ts";
import type { CallConfig } from "../config.ts";
import { formatNumber, parseE164 } from "../phone.ts";
import { readiness } from "../setup-core.ts";
import type { Assistant, PhoneNumber } from "../telnyx.ts";
import { TextField } from "./field.ts";
import type { Row } from "./list.ts";

export const CREATE_ID = "create";

export function keyField(savedKey: string | undefined): TextField {
  return new TextField({
    label: "API key",
    value: savedKey,
    placeholder: "KEY0123…",
    secret: true,
    validate: (value) => (value.length < 10 ? "That looks too short for a Telnyx API key." : undefined),
  });
}

/** Your first name, your phone number, and the voice agent's name, prefilled from the config. */
export function youFields(config: CallConfig): TextField[] {
  return [
    new TextField({ label: "Your first name", value: config.owner.name, placeholder: "Ada", validate: (value) => required(value, "your first name", 40) }),
    new TextField({
      label: "Your phone number",
      value: config.owner.number ? formatNumber(config.owner.number) : "",
      placeholder: "+1 555 123 4567",
      validate: (value) => (parseE164(value) ? undefined : "Use + and the country code, such as +1 555 123 4567."),
      preview: (value) => {
        const number = parseE164(value);
        return number ? `✓ ${formatNumber(number)}` : undefined;
      },
    }),
    new TextField({ label: "The voice agent's name", value: config.agentName, validate: (value) => required(value, "a name", 30) }),
  ];
}

/** "Create" first, then each assistant tagged with whether pi can brief it. Selects the current or a previous pi-telnyx agent. */
export function agentRows(assistants: readonly Assistant[], currentId: string | undefined): { rows: Row[]; selected: string } {
  const rows: Row[] = [{ id: CREATE_ID, label: "Create a new voice agent", detail: "recommended", tag: { text: "new", tone: "accent" } }];
  for (const assistant of assistants) {
    const state = readiness(assistant);
    rows.push({
      id: assistant.id,
      label: assistant.name,
      detail: assistant.id === currentId ? "current" : undefined,
      tag:
        state === "ready"
          ? { text: "ready", tone: "success" }
          : state === "update"
            ? { text: "pi will update it", tone: "warning" }
            : { text: "no phone line", tone: "error" },
    });
  }
  const previous =
    assistants.find((item) => item.id === currentId) ?? assistants.find((item) => item.name === ASSISTANT_NAME && readiness(item) === "ready");
  return { rows, selected: previous?.id ?? CREATE_ID };
}

/**
 * Each number tagged with where it routes now. Selects the saved caller ID, a number already on the agent, or a
 * number that routes nowhere, so pressing enter does not take over a line in use.
 */
export function numberRows(numbers: readonly PhoneNumber[], appId: string | undefined, from: string | undefined): { rows: Row[]; selected?: string } {
  const rows: Row[] = numbers.map((number) => ({
    id: number.id,
    label: formatNumber(number.phoneNumber),
    tag:
      appId !== undefined && number.connectionId === appId
        ? { text: "on this voice agent", tone: "success" }
        : number.connectionName
          ? { text: `on ${number.connectionName}`, tone: "warning" }
          : { text: "not routed yet", tone: "muted" },
  }));
  const preferred =
    numbers.find((number) => number.phoneNumber === from) ??
    numbers.find((number) => appId !== undefined && number.connectionId === appId) ??
    numbers.find((number) => number.connectionId === undefined);
  return { rows, selected: preferred?.id ?? rows[0]?.id };
}

function required(value: string, what: string, max: number): string | undefined {
  if (!value) return `Enter ${what}.`;
  if (value.length > max) return `Use ${max} characters or fewer.`;
  return undefined;
}
