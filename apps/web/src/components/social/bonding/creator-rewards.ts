import { readClassifiedActivity, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { useQuery } from "@tanstack/react-query";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { anyAbort } from "#web/lib/any-abort.ts";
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
      return { creator, pool: vault?.creator, rewards: result.data.value, checkpoint: result.provenance.checkpoint };
    },
    staleTime: TRADE_REFRESH_MS,
    refetchInterval: (query) => enabled && poll ? pollInterval(FEE_FALLBACK_MS, query) : false,
  }, client);
}

export function signedWithdrawal(row: Pick<ActivityRow, "kind" | "actor" | "amounts">, claimant: string) {
  return row.actor === claimant && (row.kind === "creator_fees_claimed" || row.kind === "owner_balances_claimed")
    && ((row.amounts.meme ?? ZERO) > ZERO || (row.amounts.quote ?? ZERO) > ZERO);
}

// A withdrawal stays valid after a cap transfer. Until verified, keep just the cursor,
// never the trade history. A new withdrawal starts at the head again.
type Evidence = true | Readonly<{ cursor: string | null; claimed: string }>;
type Withdrawal = Pick<ActivityRow, "kind" | "actor" | "amounts">;
type Page = Readonly<{ activity: readonly Withdrawal[]; nextCursor: string | null; checkpoint: number | null }>;

export async function checkWithdrawal(
  prior: Evidence | undefined, claimant: string, claimed: string, checkpoint: number | null, read: (cursor: string | null) => Promise<Page>,
): Promise<Evidence> {
  if (prior === true) return true;
  const cursor = prior?.claimed === claimed ? prior.cursor : null;
  const page = await read(cursor);
  if (page.activity.some(row => signedWithdrawal(row, claimant))) return true;
  // A lagging first page can skip the only matching event forever.
  if (!cursor && (checkpoint === null || page.checkpoint === null || page.checkpoint < checkpoint)) {
    throw new Error("Claim history is catching up");
  }
  if (cursor && page.nextCursor === cursor) throw new Error("Claim history did not advance");
  return { cursor: page.nextCursor, claimed };
}

export function useCreatorWithdrawal(launchId: string, expected: ExpectedDeployment | null, claimant: string | null) {
  const client = useAppQueryClient();
  const { data } = useCreatorRewards(launchId, expected, !!claimant, false);
  const payouts = [data?.creator, data?.pool].flatMap(fees => fees ? [fees.meme.claimed, fees.quote.claimed] : []);
  const paid = payouts.some(amount => amount > ZERO);
  const claimed = payouts.join(":");
  const queryKey = [...queryKeys.public, "coin-withdrawal", launchId, expected?.network, expected?.deployment, claimant];
  const evidence = useQuery({
    queryKey,
    enabled: !!claimant && paid,
    queryFn: async ({ signal }) => {
      if (!claimant) throw new Error("Missing claimant");
      return checkWithdrawal(client.getQueryData<Evidence>(queryKey), claimant, claimed, data?.checkpoint ?? null, async cursor => {
        signal.throwIfAborted();
        const dependencies = browserMarketDependencies(expected, (input, init) => fetch(input, {
          ...init, signal: anyAbort([signal, init?.signal]).signal,
        }));
        const result = await readClassifiedActivity(launchId, { limit: "100", cursor }, dependencies);
        if (result.status === "unavailable" || result.data.kind === "refused") throw new Error("Claim history unavailable");
        return { ...result.data.value, checkpoint: result.provenance.checkpoint };
      });
    },
    retry: false,
    staleTime: query => query.state.data === true ? Infinity : FEE_FALLBACK_MS,
    refetchInterval: query => {
      const previous = query.state.data;
      if (!claimant || !paid || previous === true) return false;
      if (query.state.status === "error") return pollInterval(FEE_FALLBACK_MS, query);
      return previous && (previous.cursor || previous.claimed !== claimed) ? pollInterval(TRADE_REFRESH_MS, query) : false;
    },
  }, client);
  return !!claimant && paid && evidence.data === true;
}
