import { segment, type TelnyxHttp } from "./http.ts";
import { list, record, text, unwrap, type ConversationMessage } from "./shapes.ts";
import type { Assistant } from "./telnyx.ts";

/** The voice agent's tool for asking pi something while the person is on the line. */
export const ASK_TOOL = "ask_pi";
const QUESTION = "question_for_pi";
const DISPLAY_NAME = "pi-telnyx: ask pi";

/** A question the voice agent sent during a call. */
export interface Ask {
  id: string;
  question: string;
}

/**
 * A webhook tool would need a public server. This one only sets a variable on Telnyx, and pi reads the tool call from
 * the live transcript. It is a shared tool, since adding an inline one means sending the assistant's whole tool list.
 */
const DEFINITION = {
  type: "update_dynamic_variables",
  display_name: DISPLAY_NAME,
  update_dynamic_variables: {
    name: ASK_TOOL,
    description:
      "Ask the coding agent you are calling for one short question, or tell it something it should know now, while you stay on the line. The answer arrives a few seconds later as a system message.",
    updatable_variables: [
      { name: QUESTION, type: "string", description: "One self-contained question or message, in plain words, with everything needed to understand it." },
    ],
  },
};

/** Adds the tool to the assistant or removes it. Returns whether anything changed. */
export async function setAskTool(http: TelnyxHttp, assistant: Assistant, on: boolean): Promise<boolean> {
  if (assistant.toolNames.includes(ASK_TOOL) === on) return false;
  const tools = list(await http.request("GET", "/ai/tools", { query: { "page[size]": 250 } })).map(record);
  const found = text(tools.find((tool) => tool.display_name === DISPLAY_NAME)?.id);
  const path = (id: string) => `/ai/assistants/${segment(assistant.id)}/tools/${segment(id)}`;
  if (!on) {
    if (found) await http.request("DELETE", path(found), {});
    return found !== undefined;
  }
  const id = found ?? text(record(unwrap(await http.request("POST", "/ai/tools", { body: DEFINITION }))).id);
  if (!id) throw new Error("Telnyx created the tool but returned no id.");
  await http.request("PUT", path(id), {});
  return true;
}

/** The questions in a transcript, oldest first. */
export function readAsks(messages: readonly ConversationMessage[]): Ask[] {
  return messages.flatMap((message) =>
    (message.toolCalls ?? [])
      .filter((call) => call.name === ASK_TOOL)
      .map((call) => ({ id: call.id, question: findQuestion(call.arguments) }))
      .filter((ask): ask is Ask => ask.question !== undefined),
  );
}

/** Telnyx does not document how the arguments are nested, so this looks for the variable at any depth. */
function findQuestion(value: unknown): string | undefined {
  if (Array.isArray(value)) return first(value);
  const fields = record(value);
  if (typeof fields[QUESTION] === "string") return clean(fields[QUESTION]);
  if (fields.name === QUESTION && typeof fields.value === "string") return clean(fields.value);
  return first(Object.values(fields));
}

function first(values: readonly unknown[]): string | undefined {
  for (const value of values) {
    const found = findQuestion(value);
    if (found) return found;
  }
  return undefined;
}

function clean(value: string): string | undefined {
  return value.replace(/\s+/g, " ").trim() || undefined;
}

/** What the voice agent hears from pi. The label keeps it apart from what the person says. */
export function answerMessage(answer: string): string {
  return `[Coding session] ${clean(answer) ?? ""}\nTell them now, in your own words, in one or two short sentences.`;
}

export const NO_ANSWER = "[Coding session] No answer yet. Say you will get back to them on it, and go on with the call.";

export const ASK_INSTRUCTIONS = [
  "# Your line to the coding session",
  `The coding agent you are calling for is working right now, and the ${ASK_TOOL} tool reaches it during this call.`,
  "- Use it when they ask something the TLDR and background do not answer, or when they want something looked at or started now.",
  `- First say you are checking, in a few words. Then call ${ASK_TOOL} once with one short question that makes sense on its own.`,
  "- The answer arrives as a system message that starts with [Coding session]. Until then, never guess the answer and never hang up. If they keep talking, keep the conversation going.",
  "- Pass on only what the message says. If no answer comes, say you will get back to them.",
  "- Never send passwords, codes, or card numbers through it.",
].join("\n");
