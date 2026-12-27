import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";

import { socialFeedDatabase } from "@blast/server/modules/social/feed/runtime.ts";
import { readCoinFacts } from "@blast/server/modules/social/home/coins.ts";
import { homeSpan, idsScope, readHomeBounds } from "@blast/server/modules/social/home/sql.ts";

type FactsRow = Readonly<{ coin_type: string; symbol: string | null; quote_type: string; tracked_pool_only: boolean }>;

/** `listed`: from Blast's coin list, so it is the real coin of its ticker (`coinNameIssue`). */
type NamedCoin = Readonly<{ key: string; symbol: string; listed: boolean }>;

/**
 * A coin launched on Blast: the key Home and the coin page read it by
 * (`readCoinFacts` keys a presale by its presale id and every other coin by its
 * coin type) and its ticker. Null when Home does not know the coin, for a Test
 * SUI launch, and for a coin Blast only tracks a pool of.
 */
function launchedCoinOf(facts: ReadonlyMap<string, FactsRow>, key: string): NamedCoin | null {
  const exact = facts.get(key);
  const found = exact ? [key, exact] as const : [...facts].find(([, row]) => row.coin_type === key);
  if (!found) return null;
  const [canonical, row] = found;
  if (row.tracked_pool_only || createQuoteOf(row.quote_type)?.quote_type === CREATE_TEST_SUI_QUOTE_TYPE || !row.symbol) return null;
  return { key: canonical, symbol: row.symbol, listed: false };
}

/**
 * The coin a name is for, from a coin type or a presale id. A coin launched on
 * Blast comes first, under the key and ticker its own page has, even when it is
 * on the coin list too. Any other listed coin comes from that list, as on its
 * page, because Home has no row for SUI and others. Null for the rest.
 */
export function coinNameCoinOf(facts: ReadonlyMap<string, FactsRow>, key: string): NamedCoin | null {
  const launched = launchedCoinOf(facts, key);
  if (launched) return launched;
  const listed = coreCoin(key);
  return listed ? { key: listed.coinType, symbol: listed.symbol, listed: true } : null;
}

/** `coinNameCoinOf` over Home's coin facts. */
export async function coinNameCoin(key: string, nowMs: number): Promise<NamedCoin | null> {
  const db = socialFeedDatabase();
  const span = homeSpan("24h", await readHomeBounds(db, nowMs));
  return coinNameCoinOf(await readCoinFacts(db, idsScope([key]), span), key);
}
