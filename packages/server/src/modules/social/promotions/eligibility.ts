import { CREATE_TEST_SUI_QUOTE_TYPE, createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";
import { isHighlightable } from "@blast/core/modules/social/create/coin-text-policy.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PromotionRefusal } from "@blast/core/modules/social/contracts/promotions.ts";

import { candidateOf, isBlastDust, isPresaleNotTrading, readCoinFacts, type FactsRow } from "@blast/server/modules/social/home/coins.ts";
import { isCommunityMarket } from "@blast/server/modules/social/community-trending.ts";
import { HOME_UPCOMING_SALE_MS, homeSpan, idsScope, readHomeBounds } from "@blast/server/modules/social/home/sql.ts";

/**
 * Whether a coin may hold a paid spot. A promoted coin sits in the ordinary
 * Trending list, so it has to be a coin that list would show anyway:
 *
 * - Home has to know it. A key nothing is indexed under is `unknown_coin`;
 *   nobody can pay to promote a coin that does not exist.
 * - Not Blast dust at the $1,000 line (`isBlastDust`), so money cannot put
 *   an empty coin in front of traders. Home keeps graduates down to $500,
 *   but a paid spot still needs $1,000 for every coin, on purpose.
 * - Not a Test SUI launch, which Home hides from everyone.
 * - Trending has to list its kind: not a major or a stablecoin
 *   (`isCommunityMarket`), and not a presale that is over, cancelled or still
 *   too far away to be listed.
 * - It passes the same content policy as the automatic highlight
 *   (`isHighlightable`): no slur, no founder name, nothing sexual. Paying
 *   does not buy an exception.
 *
 * The read is one coin's facts, which is why it runs on the buying route and
 * not on the list.
 */
export async function promotionEligibility(
  db: ReadableDatabase,
  coinKey: string,
  nowMs: number,
): Promise<PromotionRefusal | null> {
  const bounds = await readHomeBounds(db, nowMs);
  const span = homeSpan("24h", bounds);
  const facts = await readCoinFacts(db, idsScope([coinKey]), span);
  const row = facts.get(coinKey);
  if (!row) return "unknown_coin";
  if (createQuoteOf(row.quote_type)?.quote_type === CREATE_TEST_SUI_QUOTE_TYPE) return "coin_not_eligible";
  if (!isCommunityMarket(row.coin_type) || (isPresaleNotTrading(row) && !isListedPresale(row, nowMs))) return "coin_not_eligible";
  if (!isHighlightable({ name: row.name, symbol: row.symbol })) return "coin_not_eligible";
  const candidate = candidateOf(row, undefined, span);
  if (isBlastDust(candidate.facts, candidate.marketCapUsd)) return "coin_not_eligible";
  return null;
}

/** A sale Trending lists: open, or opening soon enough (`presaleScopeSql`). */
function isListedPresale(row: Pick<FactsRow, "lifecycle" | "start_ms" | "end_ms">, nowMs: number): boolean {
  return row.lifecycle === "open" && Number(row.start_ms) <= nowMs + HOME_UPCOMING_SALE_MS && Number(row.end_ms) > nowMs;
}
