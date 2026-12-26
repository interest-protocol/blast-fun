import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  readLaunchRewards,
  type LaunchRewards,
} from "@blast/core/modules/launchpad-contract/rewards.ts";
import { defaultMarketDataDependencies } from "@blast/core/modules/read-routing/blast-infra.ts";
import type { ScannerMarket } from "./market.ts";

export type Claimed = { meme: bigint; quote: bigint };

export function claimedByCreator(
  coin: ScannerMarket,
  rewards: LaunchRewards,
): Claimed | undefined {
  if (
    rewards.launchId !== coin.launchId ||
    rewards.coin !== coin.type ||
    rewards.quote !== coin.market.quote.type
  )
    return;
  if (coin.curve?.lifecycle === "migrated" && !rewards.vault) return;
  return {
    meme:
      rewards.creator.meme.claimed +
      (rewards.vault?.creator.meme.claimed ?? 0n),
    quote:
      rewards.creator.quote.claimed +
      (rewards.vault?.creator.quote.claimed ?? 0n),
  };
}

// A creator cap is transferable. These are claimed amounts on this coin,
// never fees accrued, protocol revenue or an assertion about the recipient.
export async function scannerFees(
  db: ReadableDatabase,
  coin: ScannerMarket,
): Promise<Claimed | undefined> {
  if (coin.launchId) {
    const dependencies = defaultMarketDataDependencies();
    if (!dependencies.expected || dependencies.expected.network !== "mainnet")
      return;
    const r = await readLaunchRewards(coin.launchId, dependencies);
    if (
      r.status !== "fresh" ||
      r.data.kind !== "answer" ||
      r.provenance.lagMs === null ||
      r.provenance.lagMs > 60000
    )
      return;
    return claimedByCreator(coin, r.data.value);
  }
  if (!coin.market.presale_id) return;
  const { rows } = await db.read<{ meme: string; quote: string }>(
    `SELECT owner_claimed_meme::text AS meme,owner_claimed_quote::text AS quote
    FROM chain_read_v1.vaults WHERE origin_id=$1 AND origin_kind='presale'
      AND meme_type=$2 AND quote_type=$3 LIMIT 2`,
    [coin.market.presale_id, coin.type, coin.market.quote.type],
  );
  if (rows.length === 1 && rows[0]!.meme && rows[0]!.quote)
    return { meme: BigInt(rows[0]!.meme), quote: BigInt(rows[0]!.quote) };
}
