import { SUI_TRANSACTION_DIGEST_PATTERN } from "@blast/core/lib/sui/digest.ts";
import type { SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";

/**
 * Links on the explorer the viewer chose (Settings → Transactions → Explorer;
 * `useDevicePrefs().explorer`). Mainnet only. Each returns null for a value
 * that is not a digest, an address, an object id or a coin type, so a caller
 * never links to a malformed path.
 *
 * Page shapes, checked on each site (2026-12-17):
 * - Suiscan: `suiscan.xyz/mainnet/{tx,account,object,coin}/<value>`
 * - SuiVision: `suivision.xyz/{txblock,account,object,coin}/<value>`
 * - tide: `tide.ad/{tx,address,object,coin}/<value>`
 * - DevXplorer: one search page that opens whatever it is given,
 *   `devxplorer.io/?search=<value>&network=mainnet`
 */
const ADDRESS = /^0x[0-9a-fA-F]{1,64}$/;
/** A coin type, `<address>::<module>::<Name>`, as the explorers spell it in their own links. */
const COIN = /^0x[0-9a-fA-F]{1,64}::[A-Za-z_][A-Za-z0-9_]*::[A-Za-z_][A-Za-z0-9_]*$/;

export const EXPLORER_NAMES: Readonly<Record<SocialExplorer, string>> = {
  devxplorer: "DevXplorer",
  suiscan: "Suiscan",
  suivision: "SuiVision",
  tide: "tide",
};

export type ExplorerPage = "tx" | "account" | "object" | "coin";

const PATHS: Readonly<Record<Exclude<SocialExplorer, "devxplorer">, Readonly<Record<ExplorerPage, string>>>> = {
  suiscan: { tx: "https://suiscan.xyz/mainnet/tx/", account: "https://suiscan.xyz/mainnet/account/", object: "https://suiscan.xyz/mainnet/object/", coin: "https://suiscan.xyz/mainnet/coin/" },
  suivision: { tx: "https://suivision.xyz/txblock/", account: "https://suivision.xyz/account/", object: "https://suivision.xyz/object/", coin: "https://suivision.xyz/coin/" },
  tide: { tx: "https://tide.ad/tx/", account: "https://tide.ad/address/", object: "https://tide.ad/object/", coin: "https://tide.ad/coin/" },
};

const VALID: Readonly<Record<ExplorerPage, RegExp>> = {
  tx: SUI_TRANSACTION_DIGEST_PATTERN,
  account: ADDRESS,
  object: ADDRESS,
  coin: COIN,
};

/** The page for `value` (a digest, an address, an object id or a coin type) on the chosen explorer. */
export function explorerUrl(explorer: SocialExplorer, page: ExplorerPage, value: string): string | null {
  if (!VALID[page].test(value)) return null;
  if (explorer === "devxplorer") return `https://devxplorer.io/?search=${encodeURIComponent(value)}&network=mainnet`;
  return PATHS[explorer][page] + value;
}

export function explorerTransactionUrl(explorer: SocialExplorer, digest: string): string | null {
  return explorerUrl(explorer, "tx", digest);
}

export function explorerAccountUrl(explorer: SocialExplorer, address: string): string | null {
  return explorerUrl(explorer, "account", address);
}

export function explorerObjectUrl(explorer: SocialExplorer, id: string): string | null {
  return explorerUrl(explorer, "object", id);
}
