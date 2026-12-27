"use client";

import clsx from "clsx";
import { lazy, Suspense, useState, type ReactNode } from "react";

import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { headerDollars } from "#web/components/blast-ui/header-figures.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { CloseIcon, HistoryIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { OrdersFrame } from "#web/components/launchpad/trade/orders/OrdersFrame.tsx";
import { ShowLimits } from "#web/components/launchpad/trade/orders/ShowLimits.tsx";

import { usePositionPreferences } from "../profile/use-marked-holdings.ts";
import { type BoardFilter, type BoardItem, FILTER_NAMES, FILTERS, matchesCoin, onFilter, sumOf } from "./board-model.ts";
import { BoardRow, Caution, CoinRow, type Telling } from "./board-rows.tsx";
import styles from "./board.module.css";
import { coinSums } from "./money-map.ts";
import { ORDER_NAMES, type OrderType } from "./trade-page-model.ts";
import { SignInToSee } from "./TradeWallet.tsx";
import { type Board, useRanked } from "./use-board.ts";

const OrderBook = lazy(() => import("#web/components/launchpad/trade/orders/OrderBook.tsx"));

/** The most money first. Without a price in it, its place is not known yet. */
function rankOf(values: readonly (number | null)[]): number | null {
  const { usd, more } = sumOf(values);
  return more || usd === null ? null : -usd;
}

/** Which rows the table shows: under All and Coins a row is a coin, under Limits and DCAs one order. `query` is null while the search is closed. */
export function useShownItems(board: Board) {
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [query, setQuery] = useState<string | null>(null);
  const found = ({ kind, coinType }: BoardItem) => {
    if (kind === "presale") return !query;
    const { symbol, name } = board.coinOf(coinType);
    return matchesCoin(query ?? "", symbol, name);
  };
  // A coin stands where all of it together puts it, and a price that moves never moves a row.
  const whole = useRanked(coinSums(board.items, board.addsOf).map((sum) => ({ item: { id: sum.key, sum }, rank: rankOf(sum.items.map(board.valueOf)) }))).map(({ sum }) => sum);
  const items = onFilter(board.items, filter).filter(found);
  const sums = filter === "all" ? whole.filter(({ lead }) => found(lead)) : filter === "coins" ? items.flatMap((item) => coinSums([item], board.addsOf)) : null;
  return { filter, setFilter, query, setQuery, sums, shown: sums ? sums.map(({ lead }) => lead) : items } as const;
}

export type TableProps = Telling & Readonly<{
  view: ReturnType<typeof useShownItems>;
  guest: boolean;
  /** Beside a coin's view, whose card is as tall as the chart: the table keeps to its place, and scrolls. */
  fixed?: boolean;
  /** Why no gain is known. */
  notice: ReactNode;
  address: string | undefined;
  chosen: BoardItem | null;
  onPick: (item: BoardItem) => void;
  retryOrders: () => unknown;
  retryCoins: () => unknown;
}>;

/** Up to this many rows are seen at a glance; more get a search. */
const GLANCE = 6;
const COIN_COLUMNS = ["Coin", "Amount", "24h", "Value", "Gain", "In orders"] as const;
const ORDER_COLUMNS = ["Coin", "Order", "Value", "Gain", "Status"] as const;
const NONE: Readonly<Record<BoardFilter, string>> = { all: "Nothing in your wallet yet", coins: "No coins yet", limits: "No limits waiting", dcas: "No DCAs running" };

/** What the shown rows still wait for, and what is missing from them. */
function readsOf({ board, view: { filter } }: TableProps) {
  const [coins, orders] = [filter === "all" || filter === "coins", filter !== "coins"];
  return {
    pending: (coins && board.coinsPending) || (orders && board.ordersPending),
    coinsFailed: coins && board.coinsFailed, ordersFailed: orders && board.ordersFailed,
    locked: board.limitsLocked && (filter === "all" || filter === "limits"),
  };
}

const Missing = ({ what, retry }: Readonly<{ what: string; retry: () => unknown }>) =>
  <div className={styles.notice} role="alert">{what} couldn’t load <RetryButton retry={() => void retry()} /></div>;

/** What the rows below leave out or may have wrong, each with the way to put it right. */
function Notices(props: TableProps) {
  const { board, address, notice, retryCoins, retryOrders, view: { filter } } = props;
  const { coinsFailed, ordersFailed, locked } = readsOf(props);
  return <>
    {locked && address ? <ShowLimits address={address} line /> : null}
    {coinsFailed ? <Missing retry={retryCoins} what="Your coins" /> : null}
    {ordersFailed ? <Missing retry={retryOrders} what="Your orders" /> : null}
    {board.pricesFailed ? <div className={styles.notice} role="status"><Caution>Prices may be old</Caution><RetryButton retry={board.retryPrices} /></div> : null}
    {notice && filter !== "limits" && filter !== "dcas" ? <div className={styles.notice}>{notice}</div> : null}
  </>;
}

function Rows(props: TableProps) {
  const { view: { filter, query, shown, sums }, chosen, onPick, retryOrders, retryCoins, board, positions, now, hidden } = props;
  const phone = usePhoneLayout();
  const { pending, coinsFailed, ordersFailed, locked } = readsOf(props);
  if (pending) return <SkeletonRegion className={styles.waits} label="Loading your portfolio">{Array.from({ length: 6 }, (_, row) => <SkeletonBox className={styles.wait} key={row} />)}</SkeletonRegion>;
  if (!shown.length && (coinsFailed || ordersFailed)) return <ActivityError retry={() => { if (coinsFailed) void retryCoins(); if (ordersFailed) void retryOrders(); }} title="Your portfolio couldn’t load" />;
  return <>
    <Notices {...props} />
    {sums?.map((sum) => <CoinRow board={board} chosen={chosen !== null && sum.items.some(({ id }) => id === chosen.id)} hidden={hidden} key={sum.key} now={now} onPick={onPick} phone={phone} positions={positions} sum={sum} />)}
    {sums ? null : shown.map((item) => <BoardRow board={board} chosen={item.id === chosen?.id} hidden={hidden} item={item} key={item.id} now={now} onPick={onPick} phone={phone} positions={positions} />)}
    {shown.length || (locked && filter === "limits") ? null : <EmptyState compact title={query ? "No coin by that name" : NONE[filter]} />}
  </>;
}

/** The orders that are over, limits or DCAs. */
function PastOrders({ address }: Readonly<{ address: string }>) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<OrderType>("limit");
  return <>
    <IconButton aria-haspopup="dialog" aria-label="Past orders" onClick={() => setOpen(true)} size="sm" title="Past orders" tone="muted"><HistoryIcon size={18} /></IconButton>
    <KitWindow onOpenChange={setOpen} open={open}>
      <KitWindowPopup title="Past orders" wide>
        <Seg aria-label="Kind of order" items={(["limit", "dca"] as const).map((value) => ({ value, label: value === "limit" ? "Limits" : "DCAs" }))} onValueChange={setType} value={type} />
        <Suspense fallback={<OrdersFrame />}><OrderBook address={address} key={type} kind={ORDER_NAMES[type] as "Limit" | "DCA"} showing="past" /></Suspense>
      </KitWindowPopup>
    </KitWindow>
  </>;
}

const focusFirst = (input: HTMLInputElement | null) => input?.focus({ preventScroll: true });

/** Which rows, and the ways to the ones that are not here. The search takes the filter's place while it is open. */
function Bar({ board, address, hidden, view: { filter, setFilter, query, setQuery } }: Pick<TableProps, "board" | "address" | "hidden" | "view">) {
  const phone = usePhoneLayout();
  /** What is in it, in a few characters, or how many while the money is hidden or has no price. */
  const size = (value: BoardFilter) => {
    const items = onFilter(board.items, value);
    return hidden ? items.length : headerDollars(sumOf(items.map(board.valueOf)).usd, true) ?? items.length;
  };
  return <div className={styles.bar}>
    {query === null
      ? <Seg aria-label="Show" className={styles.filter} items={FILTERS.map((value) => ({ value, label: <>{FILTER_NAMES[value]}{!phone && value !== "all" && onFilter(board.items, value).length ? <small className="num">{size(value)}</small> : null}</> }))} onValueChange={setFilter} value={filter} />
      : <FieldBox className={styles.search} size="md">
        <SearchIcon />
        <FieldBoxInput aria-label="Search your portfolio" onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setQuery(null); } }} placeholder="Search" ref={focusFirst} type="search" value={query} />
      </FieldBox>}
    {board.items.length > GLANCE || query !== null ? <IconButton aria-expanded={query !== null} aria-label={query === null ? "Search your portfolio" : "Close search"} onClick={() => setQuery(query === null ? "" : null)} size="sm" tone="muted">
      {query === null ? <SearchIcon size={18} /> : <CloseIcon size={18} />}</IconButton> : null}
    {address ? <PastOrders address={address} /> : null}
  </div>;
}

/** Where the money is: every coin, limit and DCA in one table, the most money first. */
export function BoardTable(props: TableProps) {
  const { hideSmallBalances, onHideSmallBalancesChange } = usePositionPreferences();
  const { small } = props.board;
  const { filter, query, sums } = props.view;
  if (props.guest) return <section aria-label="Your portfolio" className={clsx("k-card m", fade.surface, styles.guest)}><SignInToSee what="your coins, limits and DCAs" /></section>;
  return <section aria-label="Your portfolio" className={clsx("k-card m", fade.surface, styles.table)} data-board-keys={props.fixed ? "" : undefined} data-orders={sums ? undefined : ""} data-portfolio-table="">
    <Bar {...props} />
    <div aria-hidden="true" className={styles.columns}>{(sums ? COIN_COLUMNS : ORDER_COLUMNS).map((name) => <span key={name}>{name}</span>)}</div>
    <div className={styles.rows}>
      <Rows {...props} />
      {small && !query && (filter === "all" || filter === "coins") ? <KitButton className={styles.small} onClick={() => onHideSmallBalancesChange(!hideSmallBalances)} variant="text">{hideSmallBalances ? "Show" : "Hide"} {small} small</KitButton> : null}
    </div>
  </section>;
}
