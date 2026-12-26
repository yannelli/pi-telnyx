const E164 = /^\+[1-9]\d{6,14}$/;
const FORMATTING = /[\s().-]/g;
const OWNER_ALIASES = new Set(["me", "owner", "myself"]);

export interface Owner {
  name?: string;
  number?: string;
}

export interface Target {
  number: string;
  name?: string;
  isOwner: boolean;
  /** The owner or a saved contact: calls to listed numbers skip the confirm dialog by default. */
  listed: boolean;
}

/** Returns the E.164 form of `input`, or undefined. Spaces, dots, dashes, and parentheses are ignored. */
export function parseE164(input: string): string | undefined {
  const trimmed = input.trim();
  if (!trimmed.startsWith("+")) return undefined;
  const candidate = `+${trimmed.slice(1).replace(FORMATTING, "")}`;
  return E164.test(candidate) ? candidate : undefined;
}

/** Formats North American numbers as +1 555-123-4567 and leaves other numbers as they are. */
export function formatNumber(e164: string): string {
  const nanp = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  if (!nanp) return e164;
  return `+1 ${nanp[1]}-${nanp[2]}-${nanp[3]}`;
}

export function describeTarget(target: Target): string {
  const number = formatNumber(target.number);
  return target.name ? `${target.name} (${number})` : number;
}

/**
 * Resolves `to` to a number. An empty `to`, "me", or the owner's name means the owner.
 * A contact name (case-insensitive) means that contact. Anything else must be E.164.
 */
export function resolveTarget(
  to: string | undefined,
  owner: Owner,
  contacts: Readonly<Record<string, string>>,
): Target | { error: string } {
  const wanted = (to ?? "").trim();
  const lowered = wanted.toLowerCase();
  const ownerName = owner.name?.trim().toLowerCase();

  if (wanted === "" || OWNER_ALIASES.has(lowered) || (ownerName && lowered === ownerName)) {
    if (!owner.number) {
      return { error: "No owner number is set. Run /telnyx setup, or pass `to` as an E.164 number." };
    }
    return { number: owner.number, name: owner.name, isOwner: true, listed: true };
  }

  for (const [name, number] of Object.entries(contacts)) {
    if (name.toLowerCase() === lowered) {
      return { number, name, isOwner: number === owner.number, listed: true };
    }
  }

  const number = parseE164(wanted);
  if (!number) {
    return { error: `"${wanted}" is not a saved contact or an E.164 number such as +15551234567.` };
  }
  if (number === owner.number) {
    return { number, name: owner.name, isOwner: true, listed: true };
  }
  const contact = Object.entries(contacts).find(([, saved]) => saved === number);
  return { number, name: contact?.[0], isOwner: false, listed: contact !== undefined };
}
