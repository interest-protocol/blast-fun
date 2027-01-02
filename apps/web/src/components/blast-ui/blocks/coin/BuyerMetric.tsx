"use client";

import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { useBoundaryClock } from "../../use-boundary-clock.ts";

type Insights = NonNullable<HomeHoldersPage["insights"]>;

/**
 * The Checks card's New to Blast row. `settled`: the read has answered (or failed). A read that
 * answered without today's buyers draws no row (a check that did not load is not shown); while
 * it is on its way the row holds its place with a dash.
 */
export function BuyerMetric({ data, settled = false }: Readonly<{ data: Insights | null; settled?: boolean }>) {
  const buyers = data?.buyers_today;
  const midnight = buyers ? buyers.since_ms + 86_400_000 : null;
  const clock = useBoundaryClock(midnight, data?.through_ms ?? 0);
  if (settled && (!buyers || midnight === null || clock >= midnight)) return null;
  return <div data-state="none">
    <dt>New to Blast</dt>
    <dd><BuyerShare data={data} pending={!settled} /></dd>
  </div>;
}

export function BuyerShare({ data, pending = false }: Readonly<{ data: Insights | null; pending?: boolean }>) {
  const buyers = data?.buyers_today;
  const midnight = buyers ? buyers.since_ms + 86_400_000 : null;
  const clock = useBoundaryClock(midnight, data?.through_ms ?? 0);
  if (!buyers || midnight === null || clock >= midnight) {
    return pending ? <SkeletonLine label="Loading" /> : <><span aria-hidden="true">—</span><span className="sr">Unavailable</span></>;
  }
  // No buyers yet today is an answer, not a gap: it is written, never a dash.
  if (!buyers.wallets) return <span>No buyers today</span>;
  return <span title={`${buyers.new_to_blast} of ${buyers.wallets} buyers · since 00:00 UTC`}>
    {Math.round(1000 * buyers.new_to_blast / buyers.wallets) / 10}%
  </span>;
}
