import type { RoutedTrade } from "@blast/core/web/contracts/routed-trades.ts";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";

type Fill = WalletTrades["trades"][number];

export function utc(ms: number | null) {
  return ms === null ? "Time unavailable" : new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

/** One receipt can prove several fills. Keep its route as evidence, never as an extra fill. */
export function receiptTimeline(fills: readonly Fill[], routes: readonly RoutedTrade[]) {
  const groups = new Map<string, { digest: string; time: number; fills: Fill[]; route?: RoutedTrade }>();
  const seen = new Set<string>();
  for (const fill of fills) {
    if (seen.has(fill.id)) continue;
    seen.add(fill.id);
    const group = groups.get(fill.digest) ?? { digest: fill.digest, time: Number(fill.timestamp_ms), fills: [] as Fill[] };
    group.fills.push(fill);
    groups.set(fill.digest, group);
  }
  for (const route of routes) {
    const group = groups.get(route.digest);
    if (!group) groups.set(route.digest, { digest: route.digest, time: Date.parse(route.timestamp), fills: [], route });
    else group.route = route;
  }
  return [...groups.values()].sort((a, b) => b.time - a.time);
}
