import { ContactsScreen } from "./contacts.ts";
import { CostScreen } from "./cost.ts";
import { HistoryScreen } from "./history.ts";
import { IncomingScreen } from "./incoming.ts";
import type { InitialScreen, Screen, ScreenContext } from "./manager.ts";
import { ModelScreen } from "./model.ts";
import { SettingsScreen } from "./settings.ts";
import { VoiceScreen } from "./voice.ts";

/** Undefined for a screen that needs a finished setup. */
export function openScreen(context: ScreenContext, id: InitialScreen): Screen | undefined {
  const { voice, models, incoming, costs } = context.ports;
  switch (id) {
    case "contacts":
      return new ContactsScreen(context);
    case "history":
      return new HistoryScreen(context);
    case "settings":
      return new SettingsScreen(context);
    case "voice":
      return voice && new VoiceScreen(context, voice);
    case "model":
      return models && new ModelScreen(context, models);
    case "incoming":
      return incoming && new IncomingScreen(context, incoming);
    case "cost":
      return costs && new CostScreen(context);
  }
}
