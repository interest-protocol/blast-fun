import { normalizeSuiAddress } from "@mysten/sui/utils";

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
  return /^0x[0-9a-f]{64}$/i.test(value.trim());
}

/**
 * The most digits Sui's own addresses have after their leading zeros: 0x2, 0x403, 0xdee9. A wallet shown
 * as 0x7a3f…0b3d and copied without its dots has eight, so this stays below that.
 */
const SYSTEM_DIGITS = 4;

export const NOT_A_WALLET = "Not a wallet";

export type SuiAddressReading =
  | Readonly<{ kind: "wallet" | "system"; address: string }>
  | Readonly<{ kind: "missing"; count: number }>
  | Readonly<{ kind: "other" }>;

/**
 * Reads a typed or pasted address. Only a system address may be short, and is written out with its zeros.
 * Anything longer that is not whole is a wallet address that lost characters: filling it up would name a
 * stranger's wallet, so it comes back as what is missing and never as an address.
 */
export function readSuiAddress(value: string): SuiAddressReading {
  const digits = /^0x([0-9a-f]{1,64})$/i.exec(value.trim())?.[1];
  if (digits === undefined) return { kind: "other" };
  if (digits.replace(/^0+/, "").length <= SYSTEM_DIGITS) return { kind: "system", address: normalizeSuiAddress(digits) };
  if (digits.length < 64) return { kind: "missing", count: 64 - digits.length };
  return { kind: "wallet", address: normalizeSuiAddress(digits) };
}

/** Why the text is no address, for the person who typed it; null when it is one. */
export function suiAddressProblem(value: string): string | null {
  const read = readSuiAddress(value);
  if (read.kind === "other") return "Not a Sui address";
  if (read.kind !== "missing") return null;
  // Some tools drop a leading zero, and the last place to look for one lost character is the front.
  return read.count === 1 ? "1 character missing. If it starts with 0, add the 0 after 0x" : `${read.count} characters missing`;
}

/** The same for a field that pays a wallet: the address has to be written out whole. */
export function wholeSuiAddressProblem(value: string): string | null {
  return isWholeSuiAddressInput(value) ? null : suiAddressProblem(value) ?? NOT_A_WALLET;
}
