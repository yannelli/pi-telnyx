import { formatNumber } from "../phone.ts";
import {
  API_KEYS_URL,
  BUY_NUMBER_URL,
  SIGN_UP_URL,
  agentLabel,
  planTasks,
  type SetupPlan,
  type TaskId,
  type TaskState,
} from "../setup-core.ts";
import type { TextField } from "./field.ts";
import { bad, link, ok, pending, row, spinner, warn, wrap, type Hint, type ThemeLike } from "./kit.ts";
import type { ListView } from "./list.ts";

export type Step = "welcome" | "key" | "you" | "agent" | "number" | "review" | "apply" | "done";

/** The numbered steps, for the progress dots. */
export const NUMBERED_STEPS: readonly Step[] = ["key", "you", "agent", "number", "review"];

export interface WizardView {
  step: Step;
  tick: number;
  busy?: string;
  error?: string;
  envKey: boolean;
  keyField: TextField;
  youFields: readonly TextField[];
  focus: number;
  agentList: ListView;
  /** The note shown before an existing assistant's instructions are replaced. */
  agentNote?: string;
  numberList: ListView;
  hasNumbers: boolean;
  plan?: SetupPlan;
  tasks: ReadonlyMap<TaskId, TaskState>;
}

export function stepTitle(step: Step): string {
  const titles: Record<Step, string> = {
    welcome: "Set up phone calls",
    key: "Connect Telnyx",
    you: "About you",
    agent: "Voice agent",
    number: "Caller ID",
    review: "Review",
    apply: "Setting up",
    done: "Ready",
  };
  return titles[step];
}

export function stepBody(view: WizardView, theme: ThemeLike, width: number): string[] {
  const lines = bodyFor(view, theme, width);
  if (view.busy) lines.push("", `${spinner(theme, view.tick)} ${view.busy}`);
  if (view.error) {
    lines.push("");
    wrap(view.error, width - 2).forEach((line, index) => lines.push(`${index === 0 ? bad(theme) : " "} ${theme.fg("error", line)}`));
  }
  return lines;
}

export function stepHints(view: WizardView): Hint[] {
  if (view.busy) return [["esc", "stop"]];
  switch (view.step) {
    case "welcome":
      return [["enter", "start"], ["esc", "close"]];
    case "key":
      return [["enter", "check key"], ["esc", "back"]];
    case "you":
      return [["tab", "next field"], ["enter", "continue"], ["esc", "back"]];
    case "agent":
      return view.agentNote ? [["enter", "use it"], ["esc", "pick another"]] : [["↑↓", "choose"], ["enter", "select"], ["esc", "back"]];
    case "number":
      return view.hasNumbers ? [["↑↓", "choose"], ["enter", "select"], ["esc", "back"]] : [["esc", "back"]];
    case "review":
      return [["enter", "set up"], ["esc", "back"]];
    case "apply":
      return view.error ? [["enter", "retry"], ["esc", "back"]] : [];
    case "done":
      return [["enter", "call me now"], ["v", "choose a voice"], ["esc", "finish"]];
  }
}

function bodyFor(view: WizardView, theme: ThemeLike, width: number): string[] {
  const muted = (text: string) => wrap(text, width).map((line) => theme.fg("muted", line));
  switch (view.step) {
    case "welcome":
      return [
        ...wrap("Pi calls you, gives you a TLDR, asks what it needs, and keeps working with your answers.", width),
        "",
        theme.fg("muted", "You need:"),
        `  • a Telnyx account        ${theme.fg("accent", link("telnyx.com/sign-up ↗", SIGN_UP_URL))}`,
        `  • an API key              ${theme.fg("accent", link("portal: API Keys ↗", API_KEYS_URL))}`,
        `  • one Telnyx phone number ${theme.fg("accent", link("portal: Numbers ↗", BUY_NUMBER_URL))}`,
        "",
        ...muted("Setup takes about two minutes. Nothing changes in your Telnyx account until you confirm the review."),
      ];
    case "key":
      if (view.envKey) {
        return [`${ok(theme)} Using ${theme.bold("TELNYX_API_KEY")} from your environment.`, "", ...muted("Press enter to check it with Telnyx.")];
      }
      return [
        "Paste your Telnyx API key.",
        "",
        ...view.keyField.render(theme, true, width),
        "",
        ...muted("pi keeps it in an owner-only file on this machine. TELNYX_API_KEY overrides it."),
        theme.fg("accent", link("Open portal: API Keys ↗", API_KEYS_URL)),
      ];
    case "you": {
      const lines = wrap("How should the voice agent greet you, and where should it call?", width);
      view.youFields.forEach((field, index) => lines.push("", ...field.render(theme, index === view.focus, width)));
      return lines;
    }
    case "agent": {
      const lines = [...wrap("Which Telnyx AI Assistant should make the calls?", width), "", ...view.agentList.render(theme, width)];
      if (view.agentNote) lines.push("", ...wrap(view.agentNote, width - 2).map((line, index) => `${index === 0 ? warn(theme) : " "} ${line}`));
      return lines;
    }
    case "number":
      if (!view.hasNumbers) {
        return [
          `${bad(theme)} Your Telnyx account has no phone numbers yet.`,
          "",
          theme.fg("accent", link("Buy a number in the portal ↗", BUY_NUMBER_URL)),
          ...muted("Then run /telnyx setup again."),
        ];
      }
      return [...wrap("Which number should calls come from? People see it as the caller ID.", width), "", ...view.numberList.render(theme, width)];
    case "review":
      return view.plan ? review(view.plan, theme, width) : [];
    case "apply":
      return taskLines(view, theme);
    case "done":
      return view.plan ? doneLines(view.plan, theme, width) : [];
  }
}

function review(plan: SetupPlan, theme: ThemeLike, width: number): string[] {
  const lines = [
    row(theme, " ", "You", `${plan.owner.name} · ${formatNumber(plan.owner.number)}`),
    row(theme, " ", "Voice agent", `${plan.agentName}, on "${agentLabel(plan.agent)}"`),
    row(theme, " ", "Calls from", formatNumber(plan.number.phoneNumber)),
    "",
    theme.fg("muted", "When you press enter, pi will:"),
  ];
  planTasks(plan).forEach((task, index) => {
    lines.push(`  ${theme.fg("accent", `${index + 1}.`)} ${task.label}`);
    if (task.note) for (const line of wrap(task.note, width - 7)) lines.push(`     ${theme.fg("warning", line)}`);
  });
  return lines;
}

function taskLines(view: WizardView, theme: ThemeLike): string[] {
  if (!view.plan) return [];
  return planTasks(view.plan).map((task) => {
    const state = view.tasks.get(task.id) ?? "pending";
    const mark = state === "done" ? ok(theme) : state === "failed" ? bad(theme) : state === "running" ? spinner(theme, view.tick) : state === "skipped" ? warn(theme) : pending(theme);
    const label = state === "skipped" ? `${task.label} ${theme.fg("muted", "· not set, try again under Incoming calls")}` : task.label;
    return `  ${mark} ${state === "pending" ? theme.fg("muted", label) : label}`;
  });
}

function doneLines(plan: SetupPlan, theme: ThemeLike, width: number): string[] {
  return [
    `${ok(theme)} ${theme.bold("Phone calls are ready.")}`,
    "",
    ...wrap(`${plan.agentName} calls you at ${formatNumber(plan.owner.number)} from ${formatNumber(plan.number.phoneNumber)}.`, width),
    "",
    theme.fg("muted", "Try asking pi:"),
    `  ${theme.italic('"Run the tests and call me if anything fails."')}`,
    `  ${theme.italic('"Call me with a TLDR when the deploy is done."')}`,
  ];
}
