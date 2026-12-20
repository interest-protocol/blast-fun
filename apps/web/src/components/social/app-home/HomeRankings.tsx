"use client";

import { useState, useRef } from "react";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { ListIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { NextIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { readableUsd } from "#web/lib/market-format.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { blastV1Coin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { HOME_PAGE_MAX, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import { useTrendingPage } from "./use-trending-page.ts";
import styles from "./AppHomeScreen.module.css";

export function HomeRankings({ trading, window, nowMs }: { nowMs: number; trading: boolean; window: HomeTrendingWindow }) {
  const page = useTrendingPage(window, "trending", HOME_PAGE_MAX, true, trading);
  // A rank-only entry has no launch identity yet. Never renumber the coins behind it.
  const pending = page.compact.length > 0;
  const leaders = pending ? [] : page.rows.filter(isLaunch).slice(0, 10);
  const strip = useRef<HTMLDivElement>(null);
  const step = (direction: number) => {
    const node = strip.current;
    if (node) node.scrollBy({ left: direction * node.clientWidth });
  };
  const latest = { leaders, promoted: page.promoted, ranks: page.sourceRanks, window };
  const [held, setHeld] = useState<typeof latest | null>(null);
  const shown = held?.window === window ? held : latest;
  const hold = () => {
    if (leaders.length) setHeld(shown);
  };
  return <nav className={styles.rankings} aria-label="Top 10 trending coins"
    onPointerEnter={hold}
    onPointerLeave={(event) => {
      if (!event.currentTarget.matches(":focus-within")) setHeld(null);
    }}
    onFocus={hold}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) setHeld(null);
    }}>
    <div className={styles.rankHeader}>
      <strong>Trending · Top 10 <span>· {window}</span></strong>
      <IconButton aria-label="Previous rankings" onClick={() => step(-1)}><PreviousIcon /></IconButton>
      <IconButton aria-label="Next rankings" onClick={() => step(1)}><NextIcon /></IconButton>
    </div>
    <div ref={strip} className={styles.rankStrip}>
      <PaidTrending until={shown.promoted} nowMs={Math.max(nowMs, page.promotionClock)}>
        {shown.leaders.map((coin, i) => <Leader key={homeCoinKey(coin)} coin={coin}
          rank={shown.ranks?.get(homeCoinKey(coin)) ?? i + 1} />)}
      </PaidTrending>
      {shown === latest && (page.failed || (pending && page.retry) ? <KitButton variant="text" type="button"
        disabled={page.waiting || page.pending} onClick={() => void page.refetch()}>Retry Top 10</KitButton>
        : !leaders.length && (page.loading || pending
          ? <SkeletonRows className={styles.rankPending} rowClassName={styles.rankItem} count={5} label="Loading Top 10">
              <SkeletonText>#1</SkeletonText>
              <SkeletonBox className={styles.rankMark} />
              <span className={styles.rankInfo}>
                <b><SkeletonText>Ticker</SkeletonText></b>
                <span><SkeletonText>Net flow</SkeletonText><SkeletonText>Buyers</SkeletonText></span>
              </span>
            </SkeletonRows>
          : <span className={styles.rankEmpty} role="status"><ListIcon />No trending launches</span>))}
    </div>
  </nav>;
}

function isLaunch(coin: AppHomeCoin) {
  return coin.launch_id != null || coin.presale_id != null || blastV1Coin(coin.coin_type) !== undefined;
}

function Leader({ coin, rank }: { coin: AppHomeCoin; rank: number }) {
  const paid = usePaidCoin(homeCoinKey(coin));
  const net = coin.trader_stats?.net_usd;
  const flow = net == null ? null : Number(net);
  return <span className={styles.rankItem}>
    <IntentLink href={homeCoinHref(coin) ?? coinPagePath(coin.coin_type)}>
      <span>#{rank}</span>
      <Tile size="sm" symbol={coin.symbol} toneKey={coin.coin_type} src={coin.icon_url} face decorative />
      <span className={styles.rankInfo}>
        <b dir="auto"><Ticker bare symbol={coin.symbol} /></b>
        <span>
          {flow !== null && <span className={flow === 0 ? undefined : flow < 0 ? styles.outflow : styles.inflow}>
            {flow < 0 ? "−" : flow > 0 ? "+" : ""}{readableUsd(Math.abs(flow).toFixed(2))} net
          </span>}
          <span>{shortQty(coin.activity.buyers)} {coin.activity.buyers === 1 ? "buyer" : "buyers"}</span>
        </span>
      </span>
    </IntentLink>
    {paid && <PaidMark />}
  </span>;
}
