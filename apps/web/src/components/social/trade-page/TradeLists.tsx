"use client";

import { useState } from "react";

import { TradeList } from "#web/components/blast-ui/blocks/profile/TradeList.tsx";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { marketCapOf, shownMove, windowHasTrades } from "../app-home/home-coin-view.ts";
import { ListEnd } from "../app-home/ListEnd.tsx";
import { useFollowingRows } from "../app-home/use-following-rows.ts";
import { useRowFigures } from "../app-home/use-home-rows.ts";
import { compactUsdText, homeCoinKey } from "../coin-home/home-model.ts";
import { useTradeFeed } from "../profile/use-trade-feed.ts";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { SignInToSee } from "./TradeWallet.tsx";
import { homeCoinView } from "./use-trade-coin.ts";

const WINDOW = "24h";
const FIRST = 20;
const STEP = 20;

type FollowingProps = Readonly<{
  guest: boolean; nowMs: number;
  /** The coin in the form. */
  picked: string | null;
  onPick: (coin: WalletCoinView) => void;
}>;

/** The coins the account follows, and those the people it follows bought today. It belongs to the account, not to the wallet in the header. */
export function FollowedCoins({ guest, ...props }: FollowingProps) {
  return guest ? <SignInToSee what="the coins you follow" /> : <Followed {...props} />;
}

function Followed({ nowMs, picked, onPick }: Omit<FollowingProps, "guest">) {
  const read = useFollowingRows(WINDOW);
  const run = useShellActions();
  const [want, setWant] = useState(FIRST);
  const shown = read.all.slice(0, want);
  const { figuresOf } = useRowFigures(shown, { window: WINDOW, nowMs });
  if (read.state === "failed") return <ActivityError retry={() => void read.refetch()} title="Following couldn’t load" />;
  const empty = read.state === "none"
    ? <EmptyState action={<KitButton onClick={() => run("openSearch", "people")} size="sm">Find traders</KitButton>} compact title="No coins or people followed yet" />
    : <EmptyState compact title="No recent buys from people you follow" />;
  return <DataList columns={["Coin", "Market cap · 24h"]} empty={empty} itemKey={homeCoinKey} items={shown} label="Following" pending={read.state === "loading"}
    end={<ListEnd label="Loading more coins" more={read.all.length > want || read.unread} onMore={() => setWant(want + STEP)} pending={read.pending} retry={read.retryMore} shown={want} />}
    row={(row) => {
      const type = coinKey(row.coin_type) ?? row.coin_type;
      const figures = figuresOf(row);
      const cap = marketCapOf(row, figures);
      const move = shownMove(row, figures, windowHasTrades(row, figures, WINDOW, nowMs));
      return <CoinRow coin={{ type: row.coin_type, symbol: row.symbol, name: row.name, icon: row.icon_url }} onSelect={() => onPick(homeCoinView(row, nowMs))} selected={type === picked}
        sub={row.name} value={cap === null ? "No price yet" : compactUsdText(cap)} note={move?.text} noteTone={move && !move.untraded && move.dir !== "flat" ? move.dir : null} />;
    }} />;
}

type TradesProps = Readonly<{ guest: boolean; address: string | undefined; nowMs: number }>;

/** What the wallet in the header bought and sold, newest first, with what each sale made. */
export function WalletTrades({ guest, address, nowMs }: TradesProps) {
  if (guest) return <SignInToSee what="your trades" />;
  // Another wallet is another list: its first page and its open trade start over.
  return <Trades address={address} key={address} nowMs={nowMs} />;
}

function Trades({ address, nowMs }: Omit<TradesProps, "guest">) {
  const { feed, rows, results } = useTradeFeed(address ? [address] : [], address !== undefined);
  if (feed.isError && rows.length === 0) return <ActivityError retry={() => void feed.refetch()} title="Your trades couldn’t load" />;
  return <TradeList empty={<EmptyState compact title="No trades yet" />} nowMs={nowMs} pending={address === undefined || feed.isPending} results={results} rows={rows}
    end={<ListEnd label="Loading more trades" more={feed.hasNextPage} onMore={() => void feed.fetchNextPage()} pending={feed.isFetchingNextPage}
      retry={feed.isFetchNextPageError ? () => void feed.fetchNextPage() : undefined} shown={rows.length} />} />;
}
