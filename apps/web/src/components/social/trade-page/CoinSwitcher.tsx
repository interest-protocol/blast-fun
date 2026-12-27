"use client";

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { createContext, use, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CoinCaretIcon, SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { capText } from "#web/components/launchpad/trade/orders/order-math.ts";
import { readableUsdPrice } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { changeView } from "../app-home/home-coin-view.ts";
import { trendingPageOptions } from "../app-home/use-trending-page.ts";
import { useTrendingRead } from "../app-home/use-trending-read.ts";
import { marketVolume } from "../coin-home/home-model.ts";
import { capOf, useCoinMarkets } from "../coin-home/use-coin-markets.ts";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { fetchListedTradeCoins } from "../coins/swap-client";
import { tradableCoinView } from "../coins/swap-model.ts";
import { matchesCoin } from "./board-model.ts";
import { moneyText } from "./trade-money.ts";
import styles from "./switcher.module.css";

/** A coin the wallet has money in. `usd` is what it holds of it; `orders` counts the orders on it. */
export type OwnCoin = Readonly<{ type: string; symbol: string; name: string | null; icon: string | null; usd: number | null; held: boolean; orders: number; /** One whole coin in dollars. */ price: number | null }>;

export type CoinSwitch = Readonly<{
  own: readonly OwnCoin[];
  current: string | null;
  hidden: boolean;
  /** `view` where the list already names the coin in full. */
  onPick: (type: string, view: WalletCoinView | null) => void;
  /** The list under the name is open. The page keeps it: the header is drawn again once the coin's market is read. */
  listed: boolean;
  onListed: (open: boolean) => void;
  /** A phone shows the list in the sheet that is open already. */
  onOpen: (() => void) | null;
  held: boolean;
}>;
export const CoinSwitchContext = createContext<CoinSwitch | null>(null);

type Row = Readonly<{ type: string; symbol: string; name: string | null; icon: string | null; own: OwnCoin | null; market: HomeCoin | undefined; view: WalletCoinView | null }>;

const SEARCH_MS = 200;

/** What was typed, once the typing rests. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SEARCH_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return value === "" ? "" : settled;
}

const typeOf = (type: string) => coinKey(type) ?? type;
const volumeOf = (coin: HomeCoin) => Number(marketVolume(coin).usd ?? 0);

/** The wallet's coins first, then the rest of Blast by what traded today. A search also asks for coins no list has. */
function useCoinRows(own: readonly OwnCoin[], query: string) {
  const term = useSettled(query.trim().replace(/^\$/, ""));
  const { read: trending, failed, retry } = useTrendingRead(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT));
  const search = useQuery({
    queryKey: ["portfolio-coin-search", term], enabled: term !== "", staleTime: 30_000,
    queryFn: async ({ signal }) => (await fetchListedTradeCoins({ q: term }, signal)).coins.map(tradableCoinView),
  }, useAppQueryClient());
  const listed = [...trending.data?.coins ?? []].sort((a, b) => volumeOf(b) - volumeOf(a));
  const found = search.data ?? [];
  const rows = new Map<string, Omit<Row, "market">>();
  for (const coin of own) rows.set(coin.type, { ...coin, own: coin, view: null });
  for (const { coin_type, symbol, name, icon_url } of listed) {
    const type = typeOf(coin_type);
    if (!rows.has(type)) rows.set(type, { type, symbol, name, icon: icon_url, own: null, view: null });
  }
  for (const view of found) {
    const type = typeOf(view.coinType);
    if (!rows.has(type)) rows.set(type, { type, symbol: view.symbol, name: view.name, icon: view.iconUrl, own: null, view });
  }
  const { market } = useCoinMarkets([...rows.values()].map(({ type, symbol }) => ({ coinType: type, symbol })), rows.size > 0);
  const byType = new Map(listed.map((coin) => [typeOf(coin.coin_type), coin]));
  const answered = new Set(found.map(({ coinType }) => typeOf(coinType)));
  const all = [...rows.values()].filter(({ type, symbol, name }) => matchesCoin(query, symbol, name) || (term !== "" && answered.has(type)))
    .map((row): Row => ({ ...row, market: market(row.type) ?? byType.get(row.type) }));
  const searching = query.trim() !== "" && (search.isFetching || !term);
  return {
    mine: all.filter((row) => row.own), others: all.filter((row) => !row.own),
    pending: searching || (trending.isPending && !failed), failed: query ? search.isError : failed,
    retry: () => void (query ? search.refetch() : retry()),
  };
}

/** What the trader has in a coin: its worth, or how many orders wait on it. */
function holding({ usd, held, orders }: OwnCoin, hidden: boolean) {
  return held ? moneyText(usd, hidden) : `${orders} ${orders === 1 ? "order" : "orders"}`;
}

function Option({ row, id, at, current, hidden, onPick, onPoint }: Readonly<{ row: Row; id: string; at: boolean; current: boolean; hidden: boolean; onPick: () => void; onPoint: () => void }>) {
  const { market, own } = row;
  const cap = capOf(market);
  const price = String(market?.price_usd ?? own?.price ?? "");
  const move = changeView(market?.change_24h_bps ?? null);
  const figures = <span data-tone={move?.dir}>{move?.text ?? NO_VALUE}</span>;
  return <div aria-selected={at} className={clsx("num", styles.option)} data-current={current || undefined} id={id} onClick={onPick} onPointerMove={at ? undefined : onPoint} role="option" tabIndex={-1}>
    <span className={styles.coin}>
      <CoinMark coin={{ key: row.type, coinType: row.type, iconUrl: row.icon, symbol: row.symbol }} lazy size={28} />
      <b>{row.symbol}</b>{row.name && row.name !== row.symbol ? <small>{row.name}</small> : null}
    </span>
    <span>{cap ? capText(cap) : Number(price) > 0 ? readableUsdPrice(price) : NO_VALUE}</span>
    {figures}
    <span className={styles.wide}>{market ? marketVolume(market).text ?? NO_VALUE : NO_VALUE}</span>
    <span className={styles.wide}>{own ? holding(own, hidden) : NO_VALUE}</span>
  </div>;
}

/** Every coin the chart can go to, with a search that keeps the keys: arrows move, Enter picks. */
export function CoinList({ input, focus, ...switching }: Pick<CoinSwitch, "own" | "current" | "hidden" | "onPick"> & Readonly<{ input: RefObject<HTMLInputElement | null>; /** A phone keeps its keyboard down until asked. */ focus: boolean }>) {
  const { own, current, hidden, onPick } = switching;
  const id = useId();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<string | null>(null);
  const { mine, others, pending, failed, retry } = useCoinRows(own, query);
  const rows = [...mine, ...others];
  // The first row, until the trader moves: Enter takes the best match at once.
  const marked = rows.find(({ type }) => type === at) ?? rows[0];
  const list = useRef<HTMLDivElement>(null);
  const idOf = (type: string) => `${id}-${type}`;
  const move = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (event.key === "Enter" && marked) {
      event.preventDefault();
      onPick(marked.type, marked.view);
    }
    if (!by || !marked) return;
    event.preventDefault();
    const next = rows[(rows.indexOf(marked) + by + rows.length) % rows.length]!;
    setAt(next.type);
    document.getElementById(idOf(next.type))?.scrollIntoView({ block: "nearest" });
  };
  const group = (name: string, items: readonly Row[]): ReactNode => items.length ? <div aria-label={name} role="group">
    <h4 aria-hidden="true">{name}</h4>
    {items.map((row) => <Option at={row === marked} current={row.type === current} hidden={hidden} id={idOf(row.type)} key={row.type} onPick={() => onPick(row.type, row.view)} onPoint={() => setAt(row.type)} row={row} />)}
  </div> : null;
  return <div className={styles.list}>
    <FieldBox size="md">
      <SearchIcon />
      <FieldBoxInput aria-activedescendant={marked && idOf(marked.type)} aria-autocomplete="list" aria-controls={id} aria-label="Search coins" autoComplete="off" autoFocus={focus}
        onChange={(event) => { setQuery(event.currentTarget.value); setAt(null); list.current?.scrollTo({ top: 0 }); }} onKeyDown={move} placeholder="Search coins" ref={input} type="search" value={query} />
    </FieldBox>
    <div aria-hidden="true" className={styles.columns}><span>Coin</span><span>Market cap</span><span>24h</span><span className={styles.wide}>Volume</span><span className={styles.wide}>You hold</span></div>
    <div aria-label="Coins" className={styles.options} id={id} ref={list} role="listbox">
      {group("Your coins", mine)}
      {group("All coins", others)}
    </div>
    {rows.length ? null : pending ? <SkeletonRegion className={styles.waits} label="Loading coins">{Array.from({ length: 6 }, (_, row) => <SkeletonBox className={styles.wait} key={row} />)}</SkeletonRegion>
      : failed ? <ActivityError retry={retry} title="Coins couldn’t load" /> : <EmptyState compact title="No coin by that name" />}
  </div>;
}

/** The coin on the chart. A press on its name lists the others. */
export function CoinSwitcher({ children, name }: Readonly<{ children: ReactNode; name: string }>) {
  const switching = use(CoinSwitchContext);
  const input = useRef<HTMLInputElement>(null);
  if (!switching) return <span className={styles.trigger}>{children}</span>;
  const { onOpen, onPick, held, listed, onListed } = switching;
  const look = { "aria-label": `${name}. Change coin`, className: styles.trigger, disabled: held, surface: "plain" } as const;
  if (onOpen) return <BoardAction {...look} onClick={onOpen}>{children}<CoinCaretIcon size={20} /></BoardAction>;
  return <KitPopover onOpenChange={onListed} open={listed}>
    <KitPopoverTrigger render={<BoardAction {...look} />}>{children}<CoinCaretIcon size={20} /></KitPopoverTrigger>
    <KitPopoverPopup aria-label="Choose a coin" className={styles.panel} initialFocus={input} placement="below-start">
      <CoinList {...switching} focus={false} input={input} onPick={(type, view) => { onListed(false); onPick(type, view); }} />
    </KitPopoverPopup>
  </KitPopover>;
}
