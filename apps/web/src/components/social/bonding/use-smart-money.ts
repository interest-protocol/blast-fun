import { useQuery } from "@tanstack/react-query";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { SMART_MONEY_PATH, type SmartMoneyPage, type SmartMoneyRule, type SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import { SMART_MONEY_RULE } from "#web/components/blast-ui/blocks/coin/smart-money-rule.ts";
import { pollInterval, spreadMs, type AnsweredQuery } from "#web/lib/query/polling.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { currentWalletRead } from "./holder-pages.ts";
import { useWalletReadFresh } from "./use-wallet-read-fresh.ts";

/** `listed` is what the last read said; `wallets`, whom the screens mark, still has the ones that only this read missed. */
type SmartList = Readonly<{ asOfMs: number; rule: SmartMoneyRule; listed: readonly SmartMoneyScore[]; wallets: readonly SmartMoneyScore[] }>;

/**
 * One read of the list. The server leaves a wallet out while it has not counted that wallet's newest trade, so a wallet
 * leaves only when two reads in a row miss it: one that just traded never blinks out.
 */
async function readSmartMoney(signal: AbortSignal, before: SmartList | undefined): Promise<SmartList> {
  const response = await fetch(SMART_MONEY_PATH + "?leaderboard=1", { signal });
  if (!response.ok) throw new Error("Smart Money list unavailable");
  const page: SmartMoneyPage = await response.json();
  const listed = page.wallets.filter(row => row.smart && row.wallet);
  const known = new Set(listed.map(row => row.wallet));
  const recent = before && currentWalletRead(before.asOfMs, Date.now(), PORTFOLIO_PRICE_MAX_AGE_MS) ? before.listed : [];
  return { asOfMs: page.asOfMs, rule: page.smartRule ?? SMART_MONEY_RULE, listed, wallets: [...listed, ...recent.filter(row => !known.has(row.wallet))] };
}

/** Every minute; sooner after a failure while the list from before it still counts, so one failed read is never seen. */
export function nextSmartMoneyRead(query: AnsweredQuery): number {
  const { dataUpdatedAt, errorUpdatedAt } = query.state;
  const held = errorUpdatedAt > dataUpdatedAt && errorUpdatedAt - dataUpdatedAt < PORTFOLIO_PRICE_MAX_AGE_MS;
  return held ? spreadMs(20_000, errorUpdatedAt) : pollInterval(60_000, query);
}

/**
 * Who is Smart Money, for every screen that marks a wallet: the chart and the Holders tab look their wallets up in this
 * one list, so they always agree. A list counts for two minutes, through a failed read too; an older one marks nobody.
 * One public address for everybody, cached at the edge: never a read per coin or per viewer.
 */
export function useSmartMoney(enabled: boolean) {
  const client = useAppQueryClient();
  const { data, isError } = useQuery({
    queryKey: [...queryKeys.public, "smart-money"],
    enabled,
    queryFn: ({ signal, queryKey }) => readSmartMoney(signal, client.getQueryData<SmartList>(queryKey)),
    retry: false, staleTime: 30_000, refetchOnWindowFocus: true, refetchInterval: nextSmartMoneyRead,
  }, client);
  const wallets = useWalletReadFresh(data?.asOfMs) ? data?.wallets : undefined;
  const unread = isError ? "failed" as const : "loading" as const;
  return { wallets, rule: data?.rule ?? SMART_MONEY_RULE, list: wallets ? "ready" as const : unread };
}
