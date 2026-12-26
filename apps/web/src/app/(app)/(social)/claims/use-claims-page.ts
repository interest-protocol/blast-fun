"use client";

import { useEffect, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { readLaunchFeesPage } from "#web/components/social/launch-rewards/launch-rewards-client.ts";
import { feeToDo, largestFirst } from "#web/components/social/signals/claims-to-do.ts";
import type { ToDo } from "#web/components/social/signals/signals-model.ts";
import { useClaimsToDo, useRates } from "#web/components/social/signals/use-claims-to-do.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { ClaimsPage } from "./ClaimsView.tsx";

/** One slow read holds back the others this long, then the page shows what it has. */
const WAIT_MS = 6_000;

type Account = Readonly<{ account_id: string; callsign: string; wallets: readonly Readonly<{ address: string }>[] }>;

/** Launch fees of the reader's other linked wallets. Only the wallet that holds a launch's fee cap can claim them, so here they are only to see. */
function useOtherWallets(account: Account | null, wallet: string | null) {
  const others = wallet === null ? [] : [...new Set(account?.wallets.map(({ address }) => address))].filter(address => address !== wallet);
  const reads = useQueries({
    queries: others.map(address => ({
      queryKey: queryKeys.me.otherWalletFees(address), staleTime: 30_000,
      queryFn: async () => {
        const page = await readLaunchFeesPage(address, null, browserMarketDependencies(null));
        if (page.kind === "failed") throw new Error(page.reason);
        return page.rows;
      },
    })),
  }, useAppQueryClient());
  const fees = others.flatMap((address, index) => (reads[index]?.data ?? []).map(row => ({ address, row })));
  const { rateOf } = useRates(fees.map(({ row }) => row.quote));
  const rows = largestFirst(fees.flatMap(({ address, row }) => feeToDo(row, rateOf, address)
    .map((claim): ToDo => ({ ...claim, key: `${address}:${claim.key}`, name: `Creator fees · ${shortAddress(address)}` }))));
  const failed = reads.filter(read => read.isError);
  return { rows, failed: failed.length > 0, retry: () => failed.forEach(read => void read.refetch()) };
}

/** Everything Claims shows, for the account that is signed in. */
export function useClaimsPage(account: Account | null, now: number): Readonly<{ page: ClaimsPage; claims: ReturnType<typeof useClaimsToDo>["claims"] }> {
  const { claims, rows, rights, pending, failed, retry, more, loadingMore } = useClaimsToDo(account, now);
  const others = useOtherWallets(account, claims.wallet);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return {
    claims,
    page: {
      rows, rights, elsewhere: others.rows, more, loadingMore,
      pending: pending && !(waited && rows.length > 0),
      failed: failed || others.failed, retry: () => { retry(); others.retry(); },
    },
  };
}
