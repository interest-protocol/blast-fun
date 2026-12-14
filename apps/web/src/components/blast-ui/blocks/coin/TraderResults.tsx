"use client";

import { useState, type RefObject } from "react";
import Link from "next/link";
import { EmptyState } from "../../EmptyState.tsx";
import { ChartLineIcon } from "../../Icons.tsx";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useBoundaryClock } from "../../use-boundary-clock.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import styles from "./coin-top-traders.module.css";

type Insights = NonNullable<HomeHoldersPage["insights"]>;
type Trader = NonNullable<Insights["public_traders"]>[number];

export function BuyerMetric({ row, data }: Readonly<{ row?: RefObject<HTMLDivElement | null>; data: Insights | null }>) {
  return <div ref={row} data-state="none">
    <dt>New to Blast</dt>
    <dd><BuyerShare data={data} /></dd>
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

export function TraderPanel({ data, pending, fetching, message, retry }: Readonly<{
  data: Insights | null; pending: boolean; fetching: boolean; message: string; retry: () => void;
}>) {
  const { amountsHidden } = useShellPrefs();
  if (pending) return <SkeletonRegion label="Loading top traders" className={styles.board}>
    {[1, 2, 3, 4, 5, 6, 7].map(n => <div className={styles.loading} key={n}><SkeletonText>Trader name</SkeletonText><SkeletonText>+$000.00</SkeletonText></div>)}
  </SkeletonRegion>;
  if (data?.public_traders) return <TraderResults data={data} hidden={amountsHidden} />;
  return <div className={styles.retry} role="status">
    <DiagnosticText message={message} />
    <KitButton size="lg" disabled={fetching} onClick={retry}>Retry</KitButton>
  </div>;
}

export function TraderResults({ data, hidden }: Readonly<{ data: Insights; hidden: boolean }>) {
  const traders = data.public_traders;
  const [count, setCount] = useState(7);
  if (!traders) return null;
  if (!traders.length) return <EmptyState icon={<ChartLineIcon />} title="No ranked traders yet">
    Rankings include public traders with a complete trade history and at least $1 bought.
  </EmptyState>;
  return <div className={styles.board}>
    <>
      <div className={styles.columns} aria-hidden="true">
        <span>#</span><span>Trader</span><span>Bought</span><span>Sold</span><span>Holding</span><span>Profit</span>
      </div>
      <ol aria-label="Ranked by total profit">
        {traders.slice(0, count).map((trader, i) => <TraderRow key={trader.actor.callsign} trader={trader} rank={i + 1} hidden={hidden} />)}
      </ol>
      {traders.length > count && <KitButton variant="text" size="lg" onClick={() => setCount(n => n + 8)}>Show more</KitButton>}
    </>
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
        <span className={styles.avatar}><AvatarBall name={actor.callsign} src={actor.avatar_url} tone={buyerTone(actor.callsign)} size="xs" decorative /></span>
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
