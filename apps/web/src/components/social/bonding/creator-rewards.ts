import { readClassifiedActivity, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { useQuery } from "@tanstack/react-query";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readLaunchRewards } from "#web/modules/launchpad-contract/browser-rewards.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";

const ZERO = BigInt(0);
export const TRADE_REFRESH_MS = 5_000;
export const FEE_FALLBACK_MS = 30_000;

// The header and the fee panel share the public read. Only the visible panel polls.
export function useCreatorRewards(launchId: string, expected: ExpectedDeployment | null, enabled: boolean, poll: boolean) {
  const client = useAppQueryClient();
  return useQuery({
    enabled,
    queryKey: [...queryKeys.public, "creator-fees", launchId, expected?.network, expected?.deployment],
    queryFn: async () => {
      const result = await readLaunchRewards(launchId, browserMarketDependencies(expected));
      if (result.status !== "fresh" || result.data.kind === "refused") throw new Error("Creator fees unavailable");
      const { creator, vault } = result.data.value;
      return { creator, pool: vault?.creator };
    },
    staleTime: TRADE_REFRESH_MS,
    refetchInterval: (query) => enabled && poll ? pollInterval(FEE_FALLBACK_MS, query) : false,
  }, client);
}

export function signedWithdrawal(row: Pick<ActivityRow, "kind" | "actor" | "amounts">, claimant: string) {
  return row.actor === claimant && (row.kind === "creator_fees_claimed" || row.kind === "owner_balances_claimed")
    && ((row.amounts.meme ?? ZERO) > ZERO || (row.amounts.quote ?? ZERO) > ZERO);
}

// Rights can move after the first claim. Require the original claimant's own
// withdrawal. Keep the optional lookup bounded and off the chart's critical path.
export function useCreatorWithdrawal(launchId: string, expected: ExpectedDeployment | null, claimant: string | null) {
  const { data } = useCreatorRewards(launchId, expected, !!claimant, false);
  const paid = [data?.creator, data?.pool].some(fees => fees && (fees.meme.claimed > ZERO || fees.quote.claimed > ZERO));
  const evidence = useQuery({
    queryKey: [...queryKeys.public, "coin-withdrawal", launchId, expected?.network, expected?.deployment, claimant],
    enabled: !!claimant && paid,
    queryFn: async ({ signal }) => {
      if (!claimant) return false;
      const dependencies = browserMarketDependencies(expected);
      let cursor: string | null = null;
      for (let page = 0; page < 3; page++) {
        signal.throwIfAborted();
        const result = await readClassifiedActivity(launchId, { limit: "100", cursor }, dependencies);
        if (result.status === "unavailable" || result.data.kind === "refused") throw new Error("Claim history unavailable");
        if (result.data.value.activity.some(row => signedWithdrawal(row, claimant))) return true;
        cursor = result.data.value.nextCursor;
        if (!cursor) break;
      }
      return false;
    },
    retry: false,
    staleTime: query => query.state.data === true ? Infinity : FEE_FALLBACK_MS,
  }, useAppQueryClient());
  return !!claimant && paid && evidence.data === true;
}
