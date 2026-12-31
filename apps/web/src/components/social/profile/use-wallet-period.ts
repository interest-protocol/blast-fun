"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PeriodPnl, PeriodPnlEstimate } from "@blast/core/web/contracts/pnl.ts";
import type { WalletInterval } from "@blast/core/web/contracts/wallet-research.ts";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { pricedTotals, type PnlPeriod } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";
import { fetchWalletInterval } from "./wallet-page-client.ts";
import { freshWalletRead } from "./wallet-snapshot.ts";

/** One wallet's range in the shape the record draws an account's. */
function periodOf({ period, start_ms, pnl, daily_usd }: WalletInterval): PeriodPnl & { estimate: PeriodPnlEstimate } {
  const { totals, wallet_sync } = pnl;
  const priced = pricedTotals(pnl);
  return {
    period, start_ms: start_ms ?? 0, end_ms: wallet_sync.as_of_ms ?? 0,
    total_usd: totals.total_usd, realized_usd: totals.realized_usd, unrealized_change_usd: totals.unrealized_usd,
    // A public read has no opening balance, so a range has no return in percent.
    capital_usd: null, daily_usd,
    estimate: priced && {
      total_usd: priced.totals.total_usd!, realized_usd: priced.totals.realized_usd!,
      unrealized_change_usd: priced.totals.unrealized_usd!, excluded: [...priced.excluded],
    },
  };
}

type Seed = Readonly<{ month?: WalletInterval; readAt: number }>;

/** What one wallet made over a week or a month, for any address. All time needs no read of its own. */
export function useWalletPeriod(address: string, { initial = "all", enabled = true, seed }: Readonly<{ initial?: PnlPeriod; enabled?: boolean; seed?: Seed }> = {}) {
  const hydrated = useHydrated();
  const [range, setRange] = useState<PnlPeriod>(initial);
  useListContent(address ? "pnl:" + address : null, range, setRange, { restoreOnMount: true });
  const reading = hydrated && enabled && !!address && range !== "all";
  const month = seed?.month;
  const query = useQuery({
    queryKey: queryKeys.wallets.read(address, range === "all" ? "1m" : range),
    queryFn: ({ signal }) => fetchWalletInterval(address, range === "1w" ? "1w" : "1m", signal),
    ...(seed && month && range === "1m" && month.address === address ? {
      // Keep SSR and its hydration identical. A later Search navigation must
      // recheck the timestamp before starting a cursor from prefetched data.
      initialData: () => !hydrated || freshWalletRead(seed.readAt, Date.now(), month.pnl.wallet_sync) ? month : undefined,
      initialDataUpdatedAt: seed.readAt,
    } : {}),
    enabled: reading, retry: false, staleTime: 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false,
  }, useAppQueryClient());
  const interval = range !== "all" && query.isSuccess ? query.data : undefined;
  const read: Loadable<WalletInterval> = interval ? { status: "ready", value: interval } : loadableOf(query, range !== "all" && enabled && !!address);
  const result: Loadable<ReturnType<typeof periodOf>> = read.status === "ready" ? { status: "ready", value: periodOf(read.value) } : read;
  return { range, setRange, result, interval, retry: () => { if (reading) void query.refetch(); } };
}
