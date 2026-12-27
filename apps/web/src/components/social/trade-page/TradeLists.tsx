"use client";

import { TradeList } from "#web/components/blast-ui/blocks/profile/TradeList.tsx";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { ListEnd } from "../app-home/ListEnd.tsx";
import { useTradeFeed } from "../profile/use-trade-feed.ts";

type TradesProps = Readonly<{ address: string | undefined; coinType: string; symbol: string; nowMs: number }>;

/** What the wallet in the header bought and sold of one coin, newest first, with what each sale made. */
export function WalletTrades(props: TradesProps) {
  // A trade is its amounts: with those hidden there is nothing to list.
  if (useShellPrefs().amountsHidden) return <EmptyState compact title="Your amounts are hidden" />;
  return <Trades {...props} />;
}

function Trades({ address, coinType, symbol, nowMs }: TradesProps) {
  const { feed, rows, results } = useTradeFeed(address ? [address] : [], address !== undefined);
  const mine = rows.filter(({ coin }) => coinKey(coin.type) === coinType);
  if (feed.isError && rows.length === 0) return <ActivityError retry={() => void feed.refetch()} title="Your trades couldn’t load" />;
  // The feed is the whole wallet's: older pages may still hold this coin.
  const title = feed.hasNextPage ? `No ${symbol} in your latest trades` : `You haven’t traded ${symbol} yet`;
  return <TradeList empty={<EmptyState compact title={title} />} nowMs={nowMs} pending={address === undefined || feed.isPending} results={results} rows={mine}
    end={<ListEnd label="Loading more trades" more={feed.hasNextPage} onMore={() => void feed.fetchNextPage()} pending={feed.isFetchingNextPage}
      retry={feed.isFetchNextPageError ? () => void feed.fetchNextPage() : undefined} shown={rows.length} />} />;
}
