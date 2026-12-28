/** A canonical Sui object id or address: `0x` and 64 lowercase hex digits. */
export const SUI_OBJECT_ID_SOURCE = "0x[0-9a-f]{64}";
export const SUI_OBJECT_ID_PATTERN = new RegExp(`^${SUI_OBJECT_ID_SOURCE}$`);
export const SUI_ADDRESS_INPUT_PATTERN = /^0x[0-9a-fA-F]{1,64}$/;

const COIN_TYPE_SOURCE = `${SUI_OBJECT_ID_SOURCE}::[A-Za-z_][A-Za-z0-9_]{0,127}::[A-Za-z_][A-Za-z0-9_]{0,127}`;
/** A canonical coin type, `0x<64 hex>::<module>::<Name>`; Move caps an identifier at 128 characters. */
export const COIN_TYPE = new RegExp(`^${COIN_TYPE_SOURCE}$`);
/** `COIN_TYPE`, optionally followed by its type arguments (`<...>`). */
export const COIN_TYPE_WITH_GENERICS = new RegExp(`^${COIN_TYPE_SOURCE}(<.+>)?$`);

export function isSuiAddress(value: unknown): value is string {
  return typeof value === "string" && SUI_OBJECT_ID_PATTERN.test(value);
}

/** User input may use short addresses and uppercase hex digits. */
export function isSuiAddressInput(value: unknown): value is string {
  return typeof value === "string" && SUI_ADDRESS_INPUT_PATTERN.test(value);
}

/** Typed input that spells a whole Sui address, `0x` and 64 hex digits in either case, trimmed, before it is normalized. */
export function isWholeSuiAddressInput(value: string): boolean {
  return wholeSuiAddressProblem(value) === null;
}

export const NOT_AN_ADDRESS = "Not a Sui address";

/**
 * Why typed or pasted text is no whole Sui address, for the person who sent it; null when it is one. A wallet that
 * lost characters is never filled up with zeros: that would name a stranger's wallet.
 */
export function wholeSuiAddressProblem(value: string): string | null {
  const text = value.trim();
  const digits = /^0x([0-9a-f]{1,64})$/i.exec(text)?.[1];
  if (digits === undefined) return unreadableProblem(text);
  const missing = 64 - digits.length;
  if (missing === 0) return null;
  // Never which one to add: a zero in front of an address that lost its last character is a stranger's wallet too.
  return missing === 1 ? "1 character missing. Copy the full address again" : `${missing} characters missing`;
}

function unreadableProblem(text: string): string {
  if (/^[0-9a-f]{64}$/i.test(text)) return "Add 0x in front";
  if (/^0x[0-9a-f]+(?:…|\.{2,3})[0-9a-f]+$/i.test(text)) return "Paste the full address, not the short one";
  return NOT_AN_ADDRESS;
}

/**
 * One of Sui's own addresses, short or written out: at most four digits after its zeros, as 0x2, 0x403 and 0xdee9.
 * Nobody holds a key to one, so what is sent there is gone.
 */
export function isSystemAddress(value: string): boolean {
  return /^0x(?=[0-9a-f]{1,64}$)0*[0-9a-f]{0,4}$/i.test(value);
}

/** The same for a field that pays a wallet: nobody has 0x0, so what is sent there is gone. */
export function payeeProblem(value: string): string | null {
  return /^0x0{64}$/i.test(value.trim()) ? "Not a wallet" : wholeSuiAddressProblem(value);
}
