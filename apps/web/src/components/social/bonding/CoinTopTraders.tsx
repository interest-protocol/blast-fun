"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "#web/components/blast-ui/Avatar.tsx";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import styles from "./coin-top-traders.module.css";

type Insights = NonNullable<HomeHoldersPage["insights"]>;
type Trader = NonNullable<Insights["public_traders"]>[number];

function useCoinInsights(coinType: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...queryKeys.home.all, "coin-traders", coinType],
    queryFn: async ({ signal }) => {
      const page = await fetchCoinHolders(coinType, signal, { limit: 1, insights: true });
      if (page.coin_type !== coinType || !page.insights) throw new Error("Missing coin insights");
      return page.insights;
    },
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => enabled ? pollInterval(60_000, query) : false,
  }, useAppQueryClient());
}

// Checks shares the ranking read only while the row is in view.
export function BuyerCheck({ coinType }: Readonly<{ coinType: string }>) {
  const row = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!row.current) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(row.current);
    return () => observer.disconnect();
  }, []);
  const read = useCoinInsights(coinType, visible);
  return <div ref={row} data-state="none">
    <dt>New to Blast</dt>
    <dd><BuyerShare data={read.isSuccess ? read.data : null} /></dd>
  </div>;
}

export function BuyerShare({ data }: Readonly<{ data: Insights | null }>) {
  const buyers = data?.buyers_today;
  const midnight = buyers ? buyers.since_ms + 86_400_000 : null;
  const clock = useBoundaryClock(midnight, data?.through_ms ?? 0);
  if (!buyers || midnight === null || clock >= midnight) return <><span aria-hidden="true">—</span><span className="sr">Unavailable</span></>;
  if (!buyers.wallets) return <><span aria-hidden="true">—</span><span className="sr">No buyers today</span></>;
  return <span title={`${buyers.new_to_blast} of ${buyers.wallets} buyers · since 00:00 UTC`}>
    {Math.round(1000 * buyers.new_to_blast / buyers.wallets) / 10}%
  </span>;
}

export function CoinTopTraders({ coinType }: Readonly<{ coinType: string }>) {
  const { amountsHidden } = useShellPrefs();
  const read = useCoinInsights(coinType);
  if (read.isPending) return <SkeletonRegion label="Loading top traders" className={styles.board}>
    {[1, 2, 3, 4, 5, 6, 7].map(n => <div className={styles.loading} key={n}><SkeletonText>Trader name</SkeletonText><SkeletonText>+$000.00</SkeletonText></div>)}
  </SkeletonRegion>;
  if (read.isSuccess && read.data.public_traders) return <TraderResults data={read.data} hidden={amountsHidden} />;
  return <div className={styles.retry} role="status">
    <DiagnosticText message={publicErrorMessage(read.error, "Traders unavailable.", "coin_insights_unavailable")} />
    <KitButton size="lg" disabled={read.isFetching} onClick={() => void read.refetch()}>Retry</KitButton>
  </div>;
}

export function TraderResults({ data, hidden }: Readonly<{ data: Insights; hidden: boolean }>) {
  const traders = data.public_traders;
  const [count, setCount] = useState(7);
  if (!traders) return null;
  return <div className={styles.board}>
    {traders.length === 0 ? <p>No qualifying traders yet</p> : <>
      <div className={styles.columns} aria-hidden="true">
        <span>#</span><span>Trader</span><span>Bought</span><span>Sold</span><span>Holding</span><span>Profit</span>
      </div>
      <ol aria-label="Ranked by total profit">
        {traders.slice(0, count).map((trader, i) => <TraderRow key={trader.actor.callsign} trader={trader} rank={i + 1} hidden={hidden} />)}
      </ol>
      {traders.length > count && <KitButton variant="text" size="lg" onClick={() => setCount(n => n + 8)}>Show more</KitButton>}
    </>}
    <p className={styles.coverage}>Public traders · Fully tracked · $1+ bought</p>
  </div>;
}

function multiple(trader: Trader) {
  const cents = (usd: string) => BigInt(usd.replace(".", ""));
  const bought = cents(trader.bought_usd);
  if (!bought) return "—";
  const value = cents(trader.sold_usd) + cents(trader.holding_usd);
  const hundredths = (100n * value + bought / 2n) / bought;
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, "0")}×`;
}

function TraderRow({ trader, rank, hidden }: Readonly<{ trader: Trader; rank: number; hidden: boolean }>) {
  const { actor, pnl_usd: pnl } = trader;
  const sign = pnl.startsWith("-") ? "−" : pnl === "0.00" ? "" : "+";
  const direction = sign === "−" ? "down" : "up";
  const amount = (usd: string) => hidden ? HIDDEN_AMOUNT : readableUsd(usd);
  return <li>
    <Link className={styles.row} href={actor.path} prefetch={false}>
      <span className={styles.rank}>{rank}</span>
      <span className={styles.person}>
        <span className={styles.avatar}><Avatar accountId={actor.callsign} avatarUrl={actor.avatar_url} size={24} /></span>
        <span className={styles.name} title={actor.callsign}>{actor.callsign}</span>
        <span className={styles.summary}>Put in {amount(trader.bought_usd)} · holds {amount(trader.holding_usd)}</span>
      </span>
      <span className={styles.amount}><span className="sr">Bought </span>{amount(trader.bought_usd)}</span>
      <span className={styles.amount}><span className="sr">Sold </span>{amount(trader.sold_usd)}</span>
      <span className={styles.amount}><span className="sr">Holding </span>{amount(trader.holding_usd)}</span>
      <span className={styles.result}>
        <strong data-dir={hidden || !sign ? undefined : direction}>
          <span className="sr">Profit </span>{hidden ? HIDDEN_AMOUNT : sign + readableUsd(pnl.replace(/^-/, ""))}
        </strong>
        <span className={styles.multiple}>{hidden ? HIDDEN_AMOUNT : multiple(trader)}</span>
      </span>
    </Link>
  </li>;
}
