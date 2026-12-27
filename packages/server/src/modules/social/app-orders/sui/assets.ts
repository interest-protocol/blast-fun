import { normalizeStructTag } from "@mysten/sui/utils";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { chainOfAsset } from "@blast/core/modules/social/contracts/app-orders.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { readTradeCoins } from "@blast/server/modules/social/trades/coins.ts";

import type { AssetFacts } from "../quotes.ts";
import { coinTypeOf } from "./gas.ts";

/** Ours, until the app has numbers: a listed coin moves little between the price and the trade, a meme a lot. */
const SLIPPAGE_BPS = { coin: 100, meme: 300 } as const;

/** A coin on Sui that our router or a launch can trade, or null. */
export async function suiAsset(database: ReadableDatabase, assetId: string, nowMs: number): Promise<AssetFacts | null> {
  if (chainOfAsset(assetId) !== "sui") return null;
  const coinType = coinTypeOf(assetId);
  // Another spelling of a type would be another coin to everything that compares ids as text.
  if (canonical(coinType) !== coinType) return null;
  const coin = (await readTradeCoins(database, [coinType], nowMs)).get(coinType);
  if (!coin) return null;
  const kind = coreCoin(coinType) ? "coin" : "meme";
  return { asset: { asset_id: assetId, chain: "sui", kind, symbol: coin.symbol, decimals: coin.decimals }, multiplier: null, defaultSlippageBps: SLIPPAGE_BPS[kind], refusal: null };
}

function canonical(coinType: string): string | null {
  try {
    return normalizeStructTag(coinType);
  } catch {
    return null;
  }
}

const LAUNCH_SQL = "SELECT pool_id FROM chain_read_v1.pools WHERE venue = 'blast_curve' AND coin_type = $1 ORDER BY pool_id LIMIT 1";

/** The coin's Blast launch, live or graduated. */
export async function blastLaunchOf(database: ReadableDatabase, coinType: string): Promise<string | null> {
  return (await database.read<{ pool_id: string }>(LAUNCH_SQL, [coinType])).rows[0]?.pool_id ?? null;
}

/** The Privy user behind a registered Blast wallet: Blast's gas is counted for them. */
export async function walletOwner(database: ReadableDatabase, address: string): Promise<string> {
  const { rows: [owner] } = await database.read<{ privy_did: string }>("SELECT privy_did FROM presale_embedded_wallets WHERE address = $1", [address]);
  if (!owner) throw new Error("The wallet is not registered.");
  return owner.privy_did;
}
