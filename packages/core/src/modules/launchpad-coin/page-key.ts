import { fromBase58, fromHex, isValidStructTag, normalizeStructTag, toBase58, toHex } from "@mysten/sui/utils";
import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";
import { COIN_TYPE_WITH_GENERICS } from "@blast/core/lib/sui/ids.ts";

export type CoinPageKey =
  | Readonly<{ kind: "launch-id"; launchId: string }>
  | Readonly<{ kind: "coin-type"; coinType: string }>;

export function parseCoinPageKey(value: string): CoinPageKey | null {
  const launchId = parseLaunchId(value);
  if (launchId) return { kind: "launch-id", launchId };
  const short = shortLaunchId(value);
  if (short) return { kind: "launch-id", launchId: short };
  if (value.length > 512 || !/^0x[0-9a-fA-F]{1,64}::[A-Za-z0-9_:<>, ]+$/.test(value)) return null;
  // Move allows leading underscores that the SDK validator rejects. Validate
  // their shape with a letter in that position, then normalize the real tag.
  if (!isValidStructTag(value.replace(/::_(?=\w)/g, "::A"))) return null;
  const coinType = normalizeStructTag(value);
  return coinType.length <= 512 && COIN_TYPE_WITH_GENERICS.test(coinType) ? { kind: "coin-type", coinType } : null;
}

export function coinPagePath(coinTypeOrLaunchId: string): string {
  return `/coin/${encodeURIComponent(coinTypeOrLaunchId)}`;
}

// A launch ID's 32 bytes in base58: 43 or 44 letters and digits (fewer only
// for leading zero bytes), so a coin link fits a 100-character profile field
// and no autolinker trims punctuation from its end.
const SHORT_LAUNCH_ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function shortLaunchId(value: string): string | null {
  if (!SHORT_LAUNCH_ID.test(value)) return null;
  const bytes = fromBase58(value);
  // One spelling per launch: reject strings that decode but re-encode differently.
  if (bytes.length !== 32 || toBase58(bytes) !== value) return null;
  return parseLaunchId(`0x${toHex(bytes)}`);
}

/** The short, reversible link to a launch's coin page (`/coin/<base58 launch ID>`), or null for a non-canonical ID. */
export function shortCoinPagePath(launchId: string): string | null {
  return parseLaunchId(launchId) ? `/coin/${toBase58(fromHex(launchId.slice(2)))}` : null;
}
