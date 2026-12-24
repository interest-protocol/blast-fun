import { useQuery } from "@tanstack/react-query";
import { SMART_MONEY_PATH, type SmartMoneyPage, type SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The list's own rule on a server that does not stamp one (`smart-money.ts`: net > 0, top 50 by net). */
const UNSTAMPED_RULE: SmartMoneyRule = { basis: "net", cutoff: 50 };

async function readSmartMoney(signal: AbortSignal) {
  const response = await fetch(SMART_MONEY_PATH + "?leaderboard=1", { signal });
  if (!response.ok) throw new Error("Smart Money list unavailable");
  const page: SmartMoneyPage = await response.json();
  return { asOfMs: page.asOfMs, smartRule: page.smartRule ?? UNSTAMPED_RULE, wallets: page.wallets.filter(row => row.smart && row.wallet) };
}

/**
 * Who is Smart Money, for every screen that marks a wallet: the chart and the Holders tab look their wallets up in this
 * one list, so they can never disagree. One public address for everybody, cached at the edge: never a read per coin or
 * per viewer.
 */
export function useSmartMoney(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.public, "smart-money"],
    enabled,
    queryFn: ({ signal }) => readSmartMoney(signal),
    retry: false, staleTime: 30_000, refetchInterval: query => pollInterval(60_000, query),
  }, useAppQueryClient());
}
