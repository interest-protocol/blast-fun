import { shortAddress } from "@blast/core/web/format.ts";

/** Display only. The API's short address and the full wallet ID stay unchanged. */
export function holderAddress(address: string, supplied?: string): string {
  // Some vanity wallets start and end with zeroes. Keep the distinguishing
  // digits visible without changing the address used for copying or links.
  if (/^0x0000[0-9a-f]{60}$/i.test(address)) {
    const digits = address.slice(2).replace(/^0+/, "");
    if (digits.length <= 8) return "0x" + (digits || "0");
    return `0x…${digits.slice(0, 4)}…${address.slice(-4)}`;
  }
  return supplied || shortAddress(address);
}
