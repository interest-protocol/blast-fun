"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { TradeList } from "#web/components/blast-ui/blocks/profile/TradeList.tsx";
import { matchingTrades, TRADE_VIEWS, type TradeView } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import { ListSwitch } from "#web/components/blast-ui/DataList.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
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
  const [{ view, query }, set] = useState<Readonly<{ view: TradeView; query: string }>>({ view: "all", query: "" });
  useListContent("profile:trades", { view, query }, set, { restoreOnMount: true });
  return {
    view, query,
    active: view !== "all" || query.trim() !== "",
    search: { placeholder: "Search trades", value: query, onChange: ready ? (text: string) => set({ view, query: text }) : undefined },
    filter: <ListSwitch aria-label="Trades shown" items={TRADE_VIEWS} value={view} onValueChange={next => set({ view: next, query })} />,
  };
}

/** A search or a switch that leaves no row, for any of the profile's lists. */
export const noMatches = (what: string) => <EmptyState compact icon={<SearchIcon />} role="status" title={"No matching " + what} />;

export const AMOUNTS_HIDDEN = <EmptyState compact title="Amounts hidden" />;

/** An account that keeps its money to itself: say so, never that there is nothing. */
export function Withheld({ what }: Readonly<{ what: string }>) {
  return <EmptyState compact title={what + " are private"} />;
}

/** Older pages are still unread, so nothing found is not nothing there. */
export const LOOKING_BACK = <EmptyState compact role="status" title="Looking further back…" />;

/** The list's own frame with no trade in it: still reading, or hidden on this device. */
export function TradesFrame({ pending = false, empty }: Readonly<{ pending?: boolean; empty?: ReactNode }>) {
  const { search, filter } = useTradeFilter(false);
  return <TradeList rows={[]} nowMs={0} pending={pending} search={search} filter={filter} empty={empty} />;
}

type Props = Readonly<{ wallets: ProfileWallets; pnl?: SocialPnl; nowMs: number }>;

/** Every buy and sale of the chosen wallets as one list, with what each sale made. */
export function ProfileTrades({ hidden, withheld, ...props }: Props & Readonly<{ hidden: boolean; withheld?: boolean }>) {
  // The frame alone: rows, and a trade left open, go with the amounts.
  if (hidden) return <TradesFrame empty={AMOUNTS_HIDDEN} />;
  if (withheld) return <TradesFrame empty={<Withheld what="Trades" />} />;
  return <Trades {...props} />;
}

function Trades({ wallets, pnl, nowMs }: Props) {
  const { scope, pending } = wallets;
  const icons = useMemo(() => assetIcons(pnl), [pnl]);
  const { feed, rows, results } = useTradeFeed(scope, !pending, icons);
  const now = useNow(nowMs, 30_000);
  const loading = pending || (scope.length > 0 && feed.isPending);
  const { view, query, active, search, filter } = useTradeFilter(!loading);
  const shown = matchingTrades(rows, view, query);
  return <TradeList rows={shown} wallets={scope} results={results} nowMs={now} pending={loading} search={search} filter={filter}
    empty={wallets.failed ? <ActivityError title="Trades could not load" retry={wallets.retry} />
      : feed.isError && !feed.data ? <ActivityError title="Trades could not load" retry={() => void feed.refetch()} />
      : active ? noMatches("trades") : feed.hasNextPage ? LOOKING_BACK : <EmptyActivity title="No trades yet" />}
    end={feed.hasNextPage ? <MoreRows query={feed} /> : undefined} />;
}
