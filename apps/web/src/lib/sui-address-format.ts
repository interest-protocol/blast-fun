import { isValidSuiNSName, normalizeSuiNSName } from "@mysten/sui/utils";

/** What every address field answers when what was typed is neither. */
export const SUI_ADDRESS_WANTED = "Use a 0x address or name.sui";

export function suiName(value: string): string | null {
  const name = value.trim();
  return isValidSuiNSName(name) ? normalizeSuiNSName(name, "dot") : null;
}

/** A name written with dots, as it is looked up. Never one with an @: `@alice` is a trader on Blast, and alice.sui can be somebody else. */
export function dotSuiName(value: string): string | null {
  return value.includes("@") ? null : suiName(value);
}
