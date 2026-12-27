"use client";

import clsx from "clsx";
import { lazy, Suspense, useState, type ReactNode } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { headerDollars } from "#web/components/blast-ui/header-figures.ts";
import { CloseIcon, HistoryIcon, PlusIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RetryButton } from "#web/components/blast-ui/kit/RetryButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { OrdersFrame } from "#web/components/launchpad/trade/orders/OrdersFrame.tsx";
import { ShowLimits } from "#web/components/launchpad/trade/orders/ShowLimits.tsx";

import { usePositionPreferences } from "../profile/use-marked-holdings.ts";
import { BOARD_NAMES, type BoardItem, type BoardKind, matchesCoin, WHAT } from "./board-model.ts";
import { BoardRow, type Telling } from "./board-rows.tsx";
import styles from "./board.module.css";
import { SignInToSee } from "./TradeWallet.tsx";

const OrderBook = lazy(() => import("#web/components/launchpad/trade/orders/OrderBook.tsx"));

export type BoardProps = Telling & Readonly<{
  guest: boolean;
  /** Why no gain is known. */
  notice: ReactNode;
  address: string | undefined;
  chosen: BoardItem | null;
  onPick: (item: BoardItem) => void;
  onNew: (kind: "limit" | "dca") => void;
  retryOrders: () => unknown;
  retryCoins: () => unknown;
}>;

/** Up to this many coins are seen at a glance; more get a search. */
const GLANCE = 6;

const NONE: Readonly<Record<BoardKind, string>> = { dca: "No DCAs running", limit: "No limits waiting", coin: "No coins yet" };

/** The rows of one list, or the one thing that stands for them. */
export function BoardRows({ kind, query = "", notice, address, chosen, onPick, retryOrders, retryCoins, ...telling }: Omit<BoardProps, "onNew" | "guest"> & Readonly<{ kind: BoardKind; query?: string }>) {
  const { board } = telling;
  const [pending, failed] = kind === "coin" ? [board.coinsPending, board.coinsFailed] : [board.ordersPending, board.ordersFailed];
  const retry = kind === "coin" ? retryCoins : retryOrders;
  if (failed && !board.lists[kind].length) return <ActivityError retry={retry} title={`${BOARD_NAMES[kind]} couldn’t load`} />;
  if (pending) return <SkeletonRegion className={styles.waits} label={`Loading ${WHAT[kind]}`}>{Array.from({ length: 5 }, (_, row) => <SkeletonBox className={styles.wait} key={row} />)}</SkeletonRegion>;
  if (kind === "limit" && board.limitsLocked) return address ? <ShowLimits address={address} /> : null;
  const items = board.lists[kind].filter(({ coinType }) => {
    const { symbol, name } = board.coinOf(coinType);
    return matchesCoin(query, symbol, name);
  });
  if (!items.length) return <EmptyState compact title={query ? "No coin by that name" : NONE[kind]} />;
  return <>
    {failed ? <div className={styles.notice}>These may be out of date <RetryButton retry={() => void retry()} /></div> : null}
    {kind === "coin" && notice ? <div className={styles.notice}>{notice}</div> : null}
    {items.map((item) => <BoardRow {...telling} chosen={item.id === chosen?.id} item={item} key={item.id} onPick={onPick} />)}
  </>;
}

/** What stands in the orders of one kind, in dollars: "$2,337 inside". */
function insideOf(kind: "dca" | "limit", { board, hidden }: Pick<Telling, "board" | "hidden">): string | null {
  const values = board.lists[kind].map(({ order }) => order && board.worthOf(order.remaining, order.buy ? order.quote : order.asset));
  const known = values.filter((value) => value !== null);
  if (!known.length) return null;
  if (hidden) return `${HIDDEN_AMOUNT} inside`;
  return `${headerDollars(known.reduce((sum, value) => sum + value, 0))}${known.length < values.length ? "+" : ""} inside`;
}

function Column({ kind, note, actions, children, ...props }: BoardProps & Readonly<{ kind: BoardKind; note: string | null; actions: ReactNode; children?: ReactNode }>) {
  const count = props.board.lists[kind].length;
  return <section aria-label={BOARD_NAMES[kind]} className={clsx("k-card m", fade.surface, styles.column)} data-kind={kind}>
    <div className={styles.head}>
      <h2>{BOARD_NAMES[kind]}{count ? <small className="num">{count}</small> : null}</h2>
      {note ? <span className={clsx("num", styles.inside)}>{note}</span> : null}
      <div className={styles.headActions}>{actions}</div>
    </div>
    {children ?? <div className={styles.rows}><BoardRows {...props} kind={kind} /></div>}
  </section>;
}

/** The orders of one kind that are over. */
export function PastOrders({ kind, address, worded = false }: Readonly<{ kind: "dca" | "limit"; address: string; /** Its name in words, where it stands alone. */ worded?: boolean }>) {
  const [open, setOpen] = useState(false);
  const title = `Past ${BOARD_NAMES[kind]}`;
  return <>
    {worded ? <KitButton aria-haspopup="dialog" block icon={<HistoryIcon size={18} />} onClick={() => setOpen(true)} variant="text">{title}</KitButton>
      : <IconButton aria-haspopup="dialog" aria-label={title} onClick={() => setOpen(true)} size="sm" title={title} tone="muted"><HistoryIcon size={18} /></IconButton>}
    <KitWindow onOpenChange={setOpen} open={open}>
      <KitWindowPopup title={title} wide>
        <Suspense fallback={<OrdersFrame />}><OrderBook address={address} kind={kind === "dca" ? "DCA" : "Limit"} showing="past" /></Suspense>
      </KitWindowPopup>
    </KitWindow>
  </>;
}

function OrderColumn({ kind, ...props }: BoardProps & Readonly<{ kind: "dca" | "limit" }>) {
  return <Column {...props} kind={kind} note={insideOf(kind, props)} actions={<>
    {props.address ? <PastOrders address={props.address} kind={kind} /> : null}
    <KitButton aria-label={kind === "dca" ? "New DCA" : "New limit"} icon={<PlusIcon size={16} />} onClick={() => props.onNew(kind)} size="sm">New</KitButton>
  </>} />;
}

/** One search over the wallet's coins. It takes the keys as soon as it opens. */
export function Search({ query, onQuery }: Readonly<{ query: string; onQuery: (query: string) => void }>) {
  return <FieldBox className={styles.search} size="md">
    <SearchIcon />
    <FieldBoxInput aria-label="Search your coins" onChange={(event) => onQuery(event.currentTarget.value)} placeholder="Search" ref={focusFirst} type="search" value={query} />
  </FieldBox>;
}

const focusFirst = (input: HTMLInputElement | null) => input?.focus({ preventScroll: true });

function CoinColumn(props: BoardProps) {
  const [query, setQuery] = useState<string | null>(null);
  const { hideSmallBalances, onHideSmallBalancesChange } = usePositionPreferences();
  const { lists, small } = props.board;
  const many = lists.coin.length + (hideSmallBalances ? small : 0) > GLANCE;
  return <Column {...props} kind="coin" note={null} actions={many ? <IconButton aria-expanded={query !== null} aria-label={query === null ? "Search your coins" : "Close search"}
    onClick={() => setQuery(query === null ? "" : null)} size="sm" tone="muted">{query === null ? <SearchIcon size={18} /> : <CloseIcon size={18} />}</IconButton> : null}>
    {query === null ? null : <Search onQuery={setQuery} query={query} />}
    <div className={styles.rows}>
      <BoardRows {...props} kind="coin" query={query ?? ""} />
      {small && !query ? <KitButton block onClick={() => onHideSmallBalancesChange(!hideSmallBalances)} size="sm" variant="text">{hideSmallBalances ? "Show" : "Hide"} {small} small</KitButton> : null}
    </div>
  </Column>;
}

/** Everything the wallet has, in three lists that scroll by themselves. */
export function BoardLists(props: BoardProps) {
  if (props.guest) return <section aria-label="Your portfolio" className={clsx("k-card m", fade.surface, styles.guest)}><SignInToSee what="your DCAs, limits and coins" /></section>;
  return <div className={styles.board} data-board-keys="">
    <OrderColumn {...props} kind="dca" />
    <OrderColumn {...props} kind="limit" />
    <CoinColumn {...props} />
  </div>;
}
