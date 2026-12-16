import { addExact, compareExact, exactDecimal } from "@blast/core/lib/exact-amount.ts";
import type { HomeThreadPage } from "@blast/core/web/contracts/home.ts";

export type Participant = HomeThreadPage["participants"][number];

function volume(side: Participant["buys"]) {
  let total = exactDecimal("0")!;
  if (side && !side.amounts.length) return null;
  for (const amount of side?.amounts ?? []) {
    const usd = amount.usd_complete && exactDecimal(amount.usd);
    if (!usd) return null;
    total = addExact(total, usd);
  }
  return total;
}

// Listed pools may start mid-position. Rank measured activity without inventing a cost basis.
export function rankPoolTraders(participants: readonly Participant[]) {
  return participants.flatMap(({ key, actor, buys, sells }) => {
    const bought = volume(buys);
    const sold = volume(sells);
    if (!bought || !sold || (!buys && !sells)) return [];
    return [{ key, actor, bought, sold, count: (buys?.count ?? 0) + (sells?.count ?? 0), total: addExact(bought, sold) }];
  }).sort((a, b) => compareExact(b.total, a.total));
}
