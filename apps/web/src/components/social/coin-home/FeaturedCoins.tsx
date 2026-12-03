"use client";

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/Icons.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import { FeaturedCarousel } from "#web/components/presale-pages/FeaturedCarousel.tsx";
import carousel from "#web/components/presale-pages/FeaturedPresales.module.css";
import { readableUsd } from "#web/lib/market-format.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { HOME_DEFAULT_WINDOW, type HomeCoin, type HomeCoinsPage, type HomeQuery } from "@blast/core/web/contracts/home.ts";

import { PresaleMark } from "../post/PostMedia";
import { HOME_FEATURED_COINS } from "./featured-coins";
import styles from "./FeaturedCoins.module.css";
import { coinsByIdsQuery, discoverQuery } from "./home-client";
import { changeText, homeBuyRoute, homeCoinHref, homeCoinKey, marketVolume } from "./home-model";
import { coinAtPrice } from "./live-market";
import { newerHomePrice, useHomePrices, type HomeTrade } from "./use-home-prices";
import { usePriceTick, useTradeTick } from "./use-price-tick";
import { useStartBuy } from "./use-start-buy";
import { useHomeSolid } from "./use-home-solid.ts";

/** The featured market read is refreshed once a minute; the price stream moves the numbers in between. */
const FEATURED_POLL_MS = 60_000;

/** Each visit opens on a coin picked at random; the order then holds for the visit. */
function featuredOrder<T>(coins: readonly T[], flip: boolean): readonly T[] {
  return flip ? [...coins].reverse() : coins;
}

type Snapshot = Readonly<{ coin: HomeCoin; checkpoint: number }>;

/**
 * Each featured coin as the coin list below shows it: when the list's own read holds the coin, its figures and
 * checkpoint win, so the card and the row reprice the same snapshot with the same stream and say the same 24h move.
 * The list re-reads on every trade hint; the featured read only once a minute, so the two could otherwise differ.
 */
export function featuredSnapshots(coins: readonly HomeCoin[], checkpoint: number, list: HomeCoinsPage | undefined): readonly Snapshot[] {
  const listed = new Map((list?.coins ?? []).map((coin) => [homeCoinKey(coin), coin]));
  const listCheckpoint = list?.as_of?.checkpoint ?? 0;
  return coins.map((coin) => {
    const row = listed.get(homeCoinKey(coin));
    return row ? { coin: row, checkpoint: listCheckpoint } : { coin, checkpoint };
  });
}

/**
 * The list's settled read from the query cache, without adding a reader: an observer here would create the query
 * before the list mounts and drop the server seed the list passes as `initialData`.
 */
function useListPage(query: HomeQuery | undefined): HomeCoinsPage | undefined {
  const client = useAppQueryClient();
  const key = useMemo(() => query ? discoverQuery(query, true).queryKey : null, [query]);
  const subscribe = useCallback((listener: () => void) => client.getQueryCache().subscribe(listener), [client]);
  // Only while the list is on screen: a hidden list stops refreshing, and its cached page would freeze the cards.
  const read = useCallback(() => {
    const entry = key ? client.getQueryCache().find<HomeCoinsPage>({ queryKey: key, exact: true }) : undefined;
    return entry && entry.getObserversCount() > 0 ? entry.state.data : undefined;
  }, [client, key]);
  return useSyncExternalStore(subscribe, read, () => undefined);
}

/**
 * Side by side where two cards fit (up to four in view, more scroll); one at a time, rotating, where they do not.
 * Both layouts are drawn and a container query shows one, so the server's first paint already has the right one.
 * The first visit's order is random. Nothing seeds this read on the server, so server and first client render both
 * show the placeholders in a fixed order and `Math.random` never reaches hydrated markup.
 */
export function FeaturedCoins({ listQuery, nowMs, trading }: Readonly<{ listQuery?: HomeQuery; nowMs: number; trading: boolean }>) {
  const client = useAppQueryClient();
  const [flip] = useState(() => Math.random() < 0.5);
  const read = useQuery({
    ...coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true),
    refetchInterval: (query) => pollInterval(FEATURED_POLL_MS, query),
  }, client);
  const list = useListPage(listQuery);
  const checkpoint = read.data?.as_of?.checkpoint ?? 0;
  const snapshots = useMemo(() => featuredSnapshots(featuredOrder(read.data?.coins ?? [], flip), checkpoint, list), [read.data, flip, checkpoint, list]);
  const coins = useMemo(() => snapshots.map(({ coin }) => coin), [snapshots]);
  const { cues, onTradeCue } = useHomeSolid(coins, coins.length > 0);
  const latest = useHomePrices(coins, coins.length > 0, onTradeCue);
  // Until a read lands the placeholders hold the space. A failed first read says so in the same space, with a
  // retry, until another read starts; only a read that finds neither coin gives the space back.
  const unread = read.data === undefined;
  const failed = unread && read.isError && !read.isFetching;
  const waiting = unread && !failed;
  if (!unread && coins.length === 0) return null;
  const count = waiting ? HOME_FEATURED_COINS.length : coins.length;
  // The same boxes in both layouts: as many skeletons as coins, each a loaded card's height, so nothing below moves.
  const cards = waiting ? HOME_FEATURED_COINS.map((id) => <SkeletonBox className={styles.placeholder} key={`pending:${id}`} />) : snapshots.map(({ coin, checkpoint: at }) => {
    const cue = cues.get(homeCoinKey(coin));
    const trade = cue?.fresh && cue.receivedAt !== undefined && cue.kind !== "commit"
      ? { at: cue.receivedAt, direction: cue.kind === "buy" ? 1 as const : -1 as const } : null;
    return <FeaturedCoin coin={coin} key={homeCoinKey(coin)} livePrice={newerHomePrice(latest, coin, at)} nowMs={nowMs} trade={trade} trading={trading} />;
  });
  return (
    <section aria-label="Featured coins" aria-busy={waiting || undefined} className={clsx(carousel.catalogFeatured, styles.bar)} data-timing-state={unread ? "pending" : "settled"}>
      {failed ? <EmptyState action={<Button onClick={() => void read.refetch()} size="sm">Retry</Button>} className={styles.failed} compact role="alert" title="Coins couldn’t load" /> : <>
        <div className={styles.row} data-many={count > 4 || undefined} data-single={count === 1 || undefined}>{cards}</div>
        <div className={styles.rotating}><FeaturedCarousel kind="coins">{cards}</FeaturedCarousel></div>
      </>}
    </section>
  );
}

function FeaturedCoin({ coin, livePrice, nowMs, trade, trading }: Readonly<{
  coin: HomeCoin;
  livePrice: Parameters<typeof coinAtPrice>[1];
  nowMs: number;
  trade: HomeTrade | null;
  trading: boolean;
}>) {
  const market = useMemo(() => coinAtPrice(coin, livePrice), [coin, livePrice]);
  const route = trading ? homeBuyRoute(coin, nowMs) : null;
  const href = homeCoinHref(coin) ?? coinPagePath(coin.coin_type);
  const named = coin.name.trim().toLowerCase() !== coin.symbol.trim().toLowerCase();
  return (
    <div className={clsx("card", styles.slide)}>
      <PresaleMark coinType={coin.coin_type} presaleId={homeCoinKey(coin)} size={44} src={coin.icon_url} />
      <span className={styles.identity}>
        <span className={styles.symbolLine}>
          <Link className={clsx("ticker", styles.symbol)} href={href} prefetch={false}>{coin.symbol}</Link>
          {coin.verified_team ? <CoinVerifiedMark /> : null}
        </span>
        {named ? <span className={styles.name}>{coin.name}</span> : null}
      </span>
      <span className={styles.figures}>
        <MarketCap amount={market.mobile_market?.market_cap_usd ?? null} at={market.price_as_of_ms} />
        <span className={styles.moveLine}>
          <Change bps={market.price_usd === null ? null : market.change_24h_bps} trade={trade} />
          <Volume coin={coin} />
        </span>
      </span>
      {route ? <FeaturedBuy coin={coin} route={route} /> : null}
    </div>
  );
}

function FeaturedBuy({ coin, route }: Readonly<{ coin: HomeCoin; route: NonNullable<ReturnType<typeof homeBuyRoute>> }>) {
  const startBuy = useStartBuy(coin, route);
  return <Button aria-haspopup="dialog" aria-label={`Buy ${coin.symbol}`} className={styles.buy} onClick={startBuy} size="sm" variant="primary">Buy</Button>;
}

/** The headline: market cap from the live price; a change in its visible digits pulses once in its direction. */
function MarketCap({ amount, at }: Readonly<{ amount: string | null; at: number | null }>) {
  const node = useRef<HTMLSpanElement>(null);
  const display = amount === null ? null : readableUsd(amount);
  usePriceTick(node, amount, display, at);
  if (display === null) return null;
  return <span className={clsx("num", styles.mcap)}><span className="sr-only">Market cap </span><span ref={node}>{display}</span></span>;
}

/** The 24-hour move, green up and red down; a trade on the coin washes it in the trade's direction. */
function Change({ bps, trade }: Readonly<{ bps: number | null; trade: HomeTrade | null }>) {
  const node = useRef<HTMLSpanElement>(null);
  const display = bps === null ? null : changeText(bps);
  useTradeTick(node, display, trade);
  if (bps === null || display === null) return null;
  return <span className={clsx("num", styles.change, bps > 0 && styles.up, bps < 0 && styles.down)}>
    <span ref={node}>{display}</span> <span className={styles.window}>24h</span>
  </span>;
}

/** The 24-hour volume after the move, as the list's Volume column shows it (`marketVolume`); gone when nothing traded. */
function Volume({ coin }: Readonly<{ coin: HomeCoin }>) {
  const { text, label } = marketVolume(coin);
  if (text === null || text === "$0") return null;
  return <span className={clsx("num", styles.volume)}><span aria-hidden="true"><span className={styles.dot}>· </span>{text} vol</span><span className="sr-only">{label}</span></span>;
}
