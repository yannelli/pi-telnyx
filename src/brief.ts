import { ASK_INSTRUCTIONS, ASK_TOOL } from "./ask-pi.ts";
import type { GreetingSettings } from "./config.ts";

export interface CallBrief {
  /** Completes "calling about …", for example "the Friday release". */
  purpose: string;
  /** What the callee needs to know, as it should be said: two or three sentences. */
  tldr: string;
  questions: string[];
  /** Facts the voice agent may use to answer follow-up questions. Never read out. */
  context?: string;
}

export interface BriefInput extends CallBrief, Partial<GreetingSettings> {
  agentName: string;
  ownerName?: string;
  calleeName?: string;
  calleeIsOwner: boolean;
  maxMinutes: number;
  /** Whether Telnyx records audio, independent of what the greeting says. */
  recorded: boolean;
  /** The voice agent has the ask_pi tool on this call. */
  canAskPi?: boolean;
}

/** The stored assistant's instructions and greeting are exactly these two variables. */
export const INSTRUCTIONS_VARIABLE = "call_instructions";
export const GREETING_VARIABLE = "call_greeting";

export function buildVariables(input: BriefInput): Record<string, string> {
  return {
    [INSTRUCTIONS_VARIABLE]: buildInstructions(input),
    [GREETING_VARIABLE]: buildGreeting(input),
  };
}

export function recordingNotice({ recorded, announceRecording }: { recorded?: boolean; announceRecording?: boolean }): string {
  return recorded && announceRecording !== false ? " This call is recorded." : "";
}

export function buildGreeting(input: BriefInput): string {
  const purpose = clean(input.purpose);
  if (input.calleeIsOwner) {
    const hi = greetingName(input.ownerName ?? input.calleeName);
    return `${hi}, it's ${input.agentName} with a quick update on ${purpose}. Got a minute?`;
  }
  const hi = greetingName(input.calleeName);
  const forWhom = input.ownerName ? ` for ${input.ownerName}` : "";
  const disclosure = input.discloseAI === false ? "" : ", an AI assistant";
  return `${hi}, this is ${input.agentName}${disclosure} calling${forWhom} about ${purpose}.${recordingNotice(input)} Do you have a minute?`;
}

export function buildInstructions(input: BriefInput): string {
  const owner = input.ownerName ?? "the person you work for";
  const callee = input.calleeName ? clean(input.calleeName) : "the person who answered";
  const questions = input.questions.map(clean).filter((question) => question !== "");
  const context = input.context ? clean(input.context) : "";

  const role = input.calleeIsOwner
    ? `You work for ${owner}. You are calling ${owner} to brief them on your work and get the answers you need to keep going.`
    : `You are calling ${callee} on behalf of ${owner}. They may not know you, so be clear and respect their time.`;

  const questionSection =
    questions.length > 0
      ? questions.map((question, index) => `${index + 1}. ${question}`).join("\n")
      : "There are no set questions. After the TLDR, ask if they have questions or anything to pass on.";

  const sections = [
    `# Role\nYou are ${input.agentName}, an AI voice assistant on a live phone call. ${role}`,
    `# Why you are calling\n${clean(input.purpose)}`,
    `# TLDR to deliver\n${clean(input.tldr)}`,
    `# Questions to get answered, in order\n${questionSection}`,
  ];
  if (context) {
    sections.push(`# Background\nUse this only to answer their questions. Do not read it out.\n${context}`);
  }
  if (input.canAskPi) sections.push(ASK_INSTRUCTIONS);
  sections.push(
    [
      "# How to run the call",
      "1. Your greeting already asked if now is a good time. If it is not, ask when to call back, thank them, and end the call.",
      "2. Give the TLDR in your own words, in two or three short sentences. Then pause for a reaction.",
      "3. Ask the questions in order, one per turn, and wait for the full answer. If an answer is vague, ask one short follow-up, then move on. If they don't know, say that's fine and move on.",
      `4. If they ask you something, answer briefly from the TLDR and background. If the answer isn't there, ${input.canAskPi ? `use the ${ASK_TOOL} tool as described below` : `say you'll pass the question to ${owner}`}. Never guess${input.calleeIsOwner ? "" : `, and never agree to anything for ${owner} that the background does not allow`}.`,
      "5. When the questions are done, recap each answer in a few words and ask if you got it right. Fix anything they correct. Include any new instructions or information they gave.",
      `6. Ask if there's anything else they want passed on${input.calleeIsOwner ? "" : ` to ${owner}`}. Then thank them once, say goodbye, and hang up.`,
    ].join("\n"),
    [
      "# Speaking style",
      "- This is speech, not text. Use short, plain sentences, one or two per turn.",
      "- No lists, markdown, emoji, or URLs. Say numbers, dates, and times the way people say them.",
      "- Sound like a capable assistant: warm and direct, without filler or repeated thanks.",
      "- Don't read back each answer as you go. Save it for the recap.",
      "- If they interrupt, stop talking and listen.",
      "- If they ask whether you are an AI, say yes.",
      input.recorded
        ? "- This call is recorded. If they ask, say so. If they object, apologize, say you will pass that on, and hang up."
        : "- This call is not recorded, but it is transcribed. Say so if they ask.",
      `- Keep the call under ${input.maxMinutes} minutes. If it runs long, move to the recap.`,
    ].join("\n"),
    [
      "# Ending the call",
      "Use the hangup tool right after your goodbye. Also hang up if they ask to end the call, if it is the wrong person, or if the line stays silent after you have checked in twice.",
    ].join("\n"),
  );
  return sections.join("\n\n");
}

function greetingName(name: string | undefined): string {
  const first = name ? clean(name).split(/\s+/)[0] : undefined;
  return first ? `Hi ${first}` : "Hi";
}

/** Collapses whitespace and splits every brace pair so text from the agent cannot reach Telnyx's template engine. */
function clean(value: string): string {
  return value.replace(/\{(?=\{)/g, "{ ").replace(/\}(?=\})/g, "} ").replace(/[ \t]+/g, " ").trim();
}
