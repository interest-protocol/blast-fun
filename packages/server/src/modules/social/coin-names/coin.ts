import { CREATE_TEST_SUI_QUOTE_TYPE, createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";

import { socialFeedDatabase } from "@blast/server/modules/social/feed/runtime.ts";
import { readCoinFacts } from "@blast/server/modules/social/home/coins.ts";
import { homeSpan, idsScope, readHomeBounds } from "@blast/server/modules/social/home/sql.ts";

type FactsRow = Readonly<{ coin_type: string; symbol: string | null; quote_type: string; tracked_pool_only: boolean }>;

/**
 * The coin a name is for: the key Home and the coin page read it by
 * (`readCoinFacts` keys a presale by its presale id and every other coin by its
 * coin type) and its ticker. Null when Home does not know the coin, for a Test
 * SUI launch, and for a third-party coin Blast only tracks a pool of: names are
 * for coins launched on Blast.
 */
export function coinNameCoinOf(facts: ReadonlyMap<string, FactsRow>, key: string): Readonly<{ key: string; symbol: string }> | null {
  const exact = facts.get(key);
  const found = exact ? [key, exact] as const : [...facts].find(([, row]) => row.coin_type === key);
  if (!found) return null;
  const [canonical, row] = found;
  if (row.tracked_pool_only || createQuoteOf(row.quote_type)?.quote_type === CREATE_TEST_SUI_QUOTE_TYPE || !row.symbol) return null;
  return { key: canonical, symbol: row.symbol };
}

/** `coinNameCoinOf` over Home's coin facts for a pasted coin type or presale id. */
export async function coinNameCoin(key: string, nowMs: number): Promise<Readonly<{ key: string; symbol: string }> | null> {
  const db = socialFeedDatabase();
  const span = homeSpan("24h", await readHomeBounds(db, nowMs));
  return coinNameCoinOf(await readCoinFacts(db, idsScope([key]), span), key);
}
