import { addExact, compareExact, exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { shortAddress } from "@blast/core/web/format.ts";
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

// A listed market's social activity can be empty even while the indexed pools are trading.
export function rankPoolSwaps(swaps: readonly { actor: string | null; kind: string; usd: string | null }[]) {
  const wallets = new Map<string, ReturnType<typeof rankPoolTraders>[number]>();
  const incomplete = new Set<string>();
  const zero = exactDecimal("0")!;
  for (const { actor: address, kind, usd } of swaps) {
    const value = exactDecimal(usd);
    if (!address || (kind !== "venue_buy" && kind !== "venue_sell")) continue;
    if (!value || value.n <= 0n) {
      incomplete.add(address);
      continue;
    }
    const previous = wallets.get(address);
    const bought = previous?.bought ?? zero;
    const sold = previous?.sold ?? zero;
    wallets.set(address, {
      key: address, actor: { type: "address", address, short: shortAddress(address) },
      count: (previous?.count ?? 0) + 1,
      bought: kind === "venue_buy" ? addExact(bought, value) : bought,
      sold: kind === "venue_sell" ? addExact(sold, value) : sold,
      total: addExact(previous?.total ?? zero, value),
    });
  }
  return [...wallets.values()].filter(row => !incomplete.has(row.key)).sort((a, b) => compareExact(b.total, a.total));
}
