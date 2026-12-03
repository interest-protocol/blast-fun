"use client";

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/Icons.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import { FeaturedCarousel } from "#web/components/presale-pages/FeaturedCarousel.tsx";
import carousel from "#web/components/presale-pages/FeaturedPresales.module.css";
import { readableUsd } from "#web/lib/market-format.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { HOME_DEFAULT_WINDOW, type HomeCoin } from "@blast/core/web/contracts/home.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";

import { PresaleMark } from "../post/PostMedia";
import { changeText, useStartBuy } from "./CoinCard";
import styles from "./FeaturedCoins.module.css";
import { coinsByIdsQuery } from "./home-client";
import { homeBuyRoute, homeCoinHref, homeCoinKey } from "./home-model";
import { coinAtPrice } from "./live-market";
import { newerHomePrice, useHomePrices, type HomeTrade } from "./use-home-prices";
import { usePriceTick, useTradeTick } from "./use-price-tick";
import { useHomeSolid } from "./use-home-solid.ts";

/**
 * Home's top carousel shows these coins only (Jose, 2026-12-03: "carousel for nogas + joey only random").
 * An editorial pick, not a ranking: NOGAS by its sale, JOEY by its coin type, as Home's ids read keys them.
 */
export const HOME_FEATURED_COINS = [
  "0xeb9dce118d582bb2ed3e5cb7da316ed0afc6365a5eeb0e20184fb32d3f533944",
  "0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY",
] as const;

/**
 * The tab streams at most `maxPriceCoinsPerClient` coin prices, newest subscriber first. Home's list stops short of
 * it, so a full page of graduated rows never pushes these slides, or two rows, off the live price.
 */
export const HOME_LIST_PRICE_COINS = MARKET_STREAM_BUDGET.maxPriceCoinsPerClient - HOME_FEATURED_COINS.length;

/** The pair's market read is refreshed once a minute; the price stream moves the numbers in between. */
const FEATURED_POLL_MS = 60_000;

/** Each visit opens on a coin picked at random; the order then holds for the visit. */
function featuredOrder<T>(coins: readonly T[], flip: boolean): readonly T[] {
  return flip ? [...coins].reverse() : coins;
}

/**
 * The first visit's order is random. Nothing seeds this read on the server, so server and first client render both
 * show the placeholders in a fixed order and `Math.random` never reaches hydrated markup.
 */
export function FeaturedCoins({ nowMs, trading }: Readonly<{ nowMs: number; trading: boolean }>) {
  const client = useAppQueryClient();
  const [flip] = useState(() => Math.random() < 0.5);
  const read = useQuery({
    ...coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true),
    refetchInterval: (query) => pollInterval(FEATURED_POLL_MS, query),
  }, client);
  const coins = useMemo(() => featuredOrder(read.data?.coins ?? [], flip), [read.data, flip]);
  const { cues, onTradeCue } = useHomeSolid(coins, coins.length > 0);
  const latest = useHomePrices(coins, coins.length > 0, onTradeCue);
  const checkpoint = read.data?.as_of?.checkpoint ?? 0;
  // Until a read lands the placeholders hold the space, a failed first read included (its retry and poll fill
  // them); only a read that finds neither coin gives the space back.
  const waiting = read.data === undefined;
  if (!waiting && coins.length === 0) return null;
  return (
    <section aria-label="Featured coins" aria-busy={waiting || undefined} className={clsx(carousel.catalogFeatured, styles.bar)} data-timing-state={waiting ? "pending" : "settled"}>
      <FeaturedCarousel kind="coins">
        {/* Two skeleton slides hold the carousel's height until a read lands, so the lists below never move. */}
        {waiting ? HOME_FEATURED_COINS.map((id) => <SkeletonBox className={styles.placeholder} key={`pending:${id}`} />) : coins.map((coin) => {
          const cue = cues.get(homeCoinKey(coin));
          const trade = cue?.fresh && cue.receivedAt !== undefined && cue.kind !== "commit"
            ? { at: cue.receivedAt, direction: cue.kind === "buy" ? 1 as const : -1 as const } : null;
          return <FeaturedCoin coin={coin} key={homeCoinKey(coin)} livePrice={newerHomePrice(latest, coin, checkpoint)} nowMs={nowMs} trade={trade} trading={trading} />;
        })}
      </FeaturedCarousel>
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
          <Link className={styles.symbol} href={href} prefetch={false}>{coin.symbol}</Link>
          {coin.verified_team ? <CoinVerifiedMark /> : null}
        </span>
        {named ? <span className={styles.name}>{coin.name}</span> : null}
      </span>
      <span className={styles.figures}>
        <MarketCap amount={market.mobile_market?.market_cap_usd ?? null} at={market.price_as_of_ms} />
        <Change bps={market.price_usd === null ? null : market.change_24h_bps} trade={trade} />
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
