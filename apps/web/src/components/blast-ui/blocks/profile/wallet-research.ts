import { exactAtoms, exactText } from "@blast/core/web/exact-amount.ts";
import type { RoutedReceipt } from "@blast/core/web/contracts/routed-trades.ts";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";

type Fill = WalletTrades["trades"][number];

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function receiptDay(ms: number) {
  return shortDay.format(ms);
}

export function utc(ms: number | null) {
  return ms === null ? "Time unavailable" : new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

/** One receipt can prove several fills. Keep its route as evidence, never as an extra fill. */
export function receiptTimeline(fills: readonly Fill[], routes: readonly RoutedReceipt[]) {
  const groups = new Map<string, { digest: string; time: number; fills: Fill[]; route?: RoutedReceipt }>();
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

/** Gas belongs to a transaction. It can be sponsored or include a storage rebate. */
export function loadedGas(groups: ReturnType<typeof receiptTimeline>) {
  const routes = groups.flatMap(group => group.route ? [group.route] : []);
  if (!routes.length) return null;
  const total = routes.reduce((gas, route) => gas + BigInt(route.net_gas_mist), 0n);
  const label = total < 0n ? "Net rebate" : "Net gas";
  const amount = exactAtoms((total < 0n ? -total : total).toString(), 9)!;
  return label + " · " + exactText(amount) + " SUI across " + routes.length + (routes.length === 1 ? " routed receipt" : " routed receipts");
}
