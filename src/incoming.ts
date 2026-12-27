import { fallbackGreeting, hasBriefableGreeting, incomingOptions, saysOwner, withIncomingScript } from "./assistant.ts";
import { GREETING_VARIABLE } from "./brief.ts";
import type { CallConfig } from "./config.ts";
import { segment } from "./http.ts";
import { list, record, text, unwrap } from "./shapes.ts";
import type { Assistant, TelnyxClient } from "./telnyx.ts";
import { same, withoutNulls } from "./voice-draft.ts";

export type SpamPolicy = "disabled" | "flag_calls" | "reject_calls";

export interface IncomingSettings {
  /** Undefined for no limit. */
  atOnce: number | undefined;
  spam: SpamPolicy;
  /** Lets anyone who knows the assistant's id talk to it from a web page. */
  webCalls: boolean;
  /** Callers hear the owner's name. */
  sayOwner: boolean;
}

export interface Incoming {
  assistant: Assistant;
  /** The TeXML application, as Telnyx returned it. */
  app: Record<string, unknown>;
  numberId: string;
  settings: IncomingSettings;
}

export interface IncomingService {
  load(): Promise<Incoming>;
  save(incoming: Incoming, next: IncomingSettings): Promise<Incoming>;
}

export function telnyxIncomingService(client: TelnyxClient, config: CallConfig): IncomingService {
  const appId = config.texmlAppId ?? "";
  const load = async (): Promise<Incoming> => {
    const [assistant, app, numbers] = await Promise.all([
      client.getAssistant(config.assistantId ?? ""),
      readApp(client, appId),
      client.request("GET", "/phone_numbers", { query: { "filter[phone_number]": config.from?.replace(/\D/g, "") } }),
    ]);
    const numberId = text(list(numbers).map(record).find((number) => number.phone_number === config.from)?.id);
    if (!assistant) throw new Error("The voice agent no longer exists in Telnyx. Run setup again.");
    if (!numberId) throw new Error("The caller ID number is no longer in your Telnyx account. Run setup again.");
    const voice = record(unwrap(await client.request("GET", `/phone_numbers/${segment(numberId)}/voice`, {})));
    const limit = record(app.inbound).channel_limit;
    return {
      assistant,
      app,
      numberId,
      settings: {
        atOnce: typeof limit === "number" ? limit : undefined,
        spam: voice.inbound_call_screening === "reject_calls" || voice.inbound_call_screening === "flag_calls" ? voice.inbound_call_screening : "disabled",
        webCalls: assistant.settings.telephony_settings.supports_unauthenticated_web_calls === true,
        sayOwner: saysOwner(assistant),
      },
    };
  };
  return {
    load,
    async save(incoming, next) {
      const before = incoming.settings;
      if (next.atOnce !== before.atOnce) await writeLimit(client, appId, incoming.app, next.atOnce);
      if (next.spam !== before.spam) {
        await client.request("PATCH", `/phone_numbers/${segment(incoming.numberId)}/voice`, { body: { inbound_call_screening: next.spam } });
      }
      const body: Record<string, unknown> = {};
      if (next.webCalls !== before.webCalls) {
        body.telephony_settings = { ...record(withoutNulls(incoming.assistant.settings.telephony_settings)), supports_unauthenticated_web_calls: next.webCalls };
      }
      if (next.sayOwner !== before.sayOwner) {
        body.dynamic_variables = withIncomingScript(incoming.assistant, incomingOptions(config, incoming.assistant.recordsCalls, next.sayOwner));
      }
      if (Object.keys(body).length > 0) await client.updateAssistant(incoming.assistant.id, body);
      const saved = await load();
      if (!same(saved.settings, next)) throw new Error("Telnyx did not take every change. The settings here show what it has now.");
      return saved;
    },
  };
}

/** Incoming calls use the stored greeting even when pi isn't running. */
export async function syncIncomingGreeting(client: TelnyxClient, config: CallConfig): Promise<void> {
  if (!config.assistantId) return;
  const assistant = await client.getAssistant(config.assistantId);
  if (!assistant) throw new Error("The voice agent no longer exists in Telnyx. Run setup again.");
  if (!hasBriefableGreeting(assistant)) throw new Error("This voice agent uses its own greeting.");
  const greeting = fallbackGreeting(incomingOptions(config, assistant.recordsCalls, saysOwner(assistant)));
  if (assistant.dynamicVariables[GREETING_VARIABLE] === greeting) return;
  const updated = await client.updateAssistant(assistant.id, {
    dynamic_variables: { ...assistant.dynamicVariables, [GREETING_VARIABLE]: greeting },
  });
  if (updated.dynamicVariables[GREETING_VARIABLE] !== greeting) throw new Error("Telnyx did not confirm the new greeting.");
}

/** Caps how many people can be on the line at once, so a flood of calls cannot run up the bill. */
export async function limitIncoming(client: TelnyxClient, appId: string, atOnce: number): Promise<void> {
  await writeLimit(client, appId, await readApp(client, appId), atOnce);
}

async function readApp(client: TelnyxClient, appId: string): Promise<Record<string, unknown>> {
  return record(unwrap(await client.request("GET", `/texml_applications/${segment(appId)}`, {})));
}

/** PATCH /texml_applications/{id} requires the name and the voice URL, even when they stay the same. */
async function writeLimit(client: TelnyxClient, appId: string, app: Record<string, unknown>, atOnce: number | undefined): Promise<void> {
  await client.request("PATCH", `/texml_applications/${segment(appId)}`, {
    body: {
      friendly_name: app.friendly_name,
      voice_url: app.voice_url,
      inbound: { ...record(withoutNulls(app.inbound)), channel_limit: atOnce ?? null },
    },
  });
}
