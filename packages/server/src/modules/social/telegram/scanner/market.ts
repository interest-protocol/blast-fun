import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { readDexVolumes } from "../../home/dex-volume.ts";
import { curveOf, isFillingCurve, readCoinFacts } from "../../home/coins.ts";
import { readHomeMarket } from "../../home/market.ts";
import { idsScope, readHomeBounds } from "../../home/sql.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

// A shared package can define several coins. Refuse ambiguous IDs instead of choosing a ticker.
const resolveAddress = `SELECT coin_type FROM chain_read_v1.pools
  WHERE pool_id = $1 OR coin_type LIKE $1 || '::%'
  UNION SELECT sale_token FROM ${PUBLIC_PRESALES} p
  WHERE presale_id = $1 OR pool_id = $1 OR sale_token LIKE $1 || '::%'
  UNION SELECT meme_type FROM chain_read_v1.vaults
  WHERE origin_kind = 'launch' AND (pool_id = $1 OR meme_type LIKE $1 || '::%')
  LIMIT 2`;

export async function scannerMarket(
  db: ReadableDatabase,
  key: string,
  nowMs: number,
) {
  let type = key;
  if (isSuiAddress(key)) {
    const { rows } = await db.read<{ coin_type: string }>(resolveAddress, [
      key,
    ]);
    if (rows.length !== 1) return null;
    type = rows[0]!.coin_type;
  }
  if (!COIN_TYPE.test(type)) return null;
  // Home accepts public Blast curves, launch vaults and shown presales. A generic
  // Sui coin and a tracked external pool alone are insufficient.
  const bounds = await readHomeBounds(db, nowMs);
  const market = await readHomeMarket(db, type, {
    bounds,
    nowMs,
    terms: null,
    hiddenKinds: [],
  }).catch((error: unknown) => {
    if (error instanceof SocialRouteError && error.code === "not_found")
      return null;
    throw error;
  });
  if (
    !market ||
    market.coin_type !== type ||
    market.as_of.lag_ms > 60_000 ||
    TEST_SUI_COIN_TYPES.includes(market.quote.type)
  )
    return null;
  const id = market.presale_id ?? type;
  const facts = (
    await readCoinFacts(db, idsScope([id]), {
      fromMs: market.windows["24h"].from_ms,
      toMs: market.clock_ms,
    })
  ).get(id);
  if (
    !facts ||
    facts.coin_type !== type ||
    facts.tracked_pool_only ||
    facts.lifecycle !== "migrated"
  )
    return null;
  const dex = isFillingCurve(facts)
    ? undefined
    : (
        await readDexVolumes(db, [facts], "24h", bounds, [
          "trade_buy",
          "trade_sell",
        ])
      ).get(type);
  return {
    type,
    dex,
    presaleEscrow: facts.escrowed,
    launchId: facts.launch_id,
    marketCheckpoint: bounds.marketCheckpoint,
    icon: facts.icon_url,
    verified: facts.verified_team,
    symbol: facts.symbol,
    name: facts.name,
    holders: facts.holders,
    liveSupply: facts.supply ?? facts.total_supply,
    launched: facts.launched_ms,
    curve: curveOf(facts),
    market,
  };
}

export type ScannerMarket = NonNullable<
  Awaited<ReturnType<typeof scannerMarket>>
>;
