"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { TradeList } from "#web/components/blast-ui/blocks/profile/TradeList.tsx";
import { matchingTrades, TRADE_VIEWS, type TradeView } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import { ListSwitch } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useTradeFeed } from "#web/components/social/profile/use-trade-feed.ts";
import { MoreRows } from "./MoreRows.tsx";
import type { ProfileWallets } from "./use-profile-wallets.ts";

/** Coin icons the record already carries, so a trade's mark needs no read of its own. */
export function assetIcons(pnl: Pick<SocialPnl, "assets"> | undefined): ReadonlyMap<string, string | null> {
  return new Map(pnl?.assets.map(asset => [asset.coin_type, asset.icon_url]));
}

/** What a trades list shows: a search over coins and one switch, kept while its rows change. */
export function useTradeFilter(ready: boolean) {
  const [view, setView] = useState<TradeView>("all");
  const [query, setQuery] = useState("");
  return {
    view, query,
    active: view !== "all" || query.trim() !== "",
    search: { placeholder: "Search trades", value: query, onChange: ready ? setQuery : undefined },
    filter: <ListSwitch aria-label="Trades shown" items={TRADE_VIEWS} value={view} onValueChange={setView} />,
  };
}

/** A search or a switch that leaves no row, for any of the profile's lists. */
export const noMatches = (what: string) => <EmptyState compact icon={<SearchIcon />} role="status" title={"No matching " + what} />;

export const AMOUNTS_HIDDEN = <EmptyState compact title="Amounts hidden" />;

/** The list's own frame with no trade in it: still reading, or hidden on this device. */
export function TradesFrame({ pending = false, empty }: Readonly<{ pending?: boolean; empty?: ReactNode }>) {
  const { search, filter } = useTradeFilter(false);
  return <TradeList rows={[]} nowMs={0} pending={pending} search={search} filter={filter} empty={empty} />;
}

/** Every buy and sale of the chosen wallets as one list, with what each sale made. */
export function ProfileTrades({ wallets, pnl, nowMs, hidden }: Readonly<{ wallets: ProfileWallets; pnl?: SocialPnl; nowMs: number; hidden: boolean }>) {
  const { scope, pending } = wallets;
  const icons = useMemo(() => assetIcons(pnl), [pnl]);
  const { feed, rows, results } = useTradeFeed(scope, !hidden && !pending, icons);
  const now = useNow(nowMs, 30_000);
  const loading = pending || (scope.length > 0 && feed.isPending);
  const { view, query, active, search, filter } = useTradeFilter(!loading && !hidden);
  const shown = matchingTrades(rows, view, query);
  return <TradeList rows={shown} results={results} nowMs={now} pending={loading && !hidden} search={search} filter={filter}
    empty={hidden ? AMOUNTS_HIDDEN
      : wallets.failed ? <ActivityError title="Trades could not load" retry={wallets.retry} />
      : feed.isError && !feed.data ? <ActivityError title="Trades could not load" retry={() => void feed.refetch()} />
      : active ? noMatches("trades") : <EmptyActivity title="No trades yet" />}
    end={feed.hasNextPage ? <MoreRows query={feed} /> : undefined} />;
}
