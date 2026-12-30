"use client";

import { WalletFilter } from "./WalletFilter.tsx";
import Link from "next/link";
import { EmptyState } from "../../EmptyState.tsx";
import { ChartLineIcon } from "../../Icons.tsx";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SkeletonLine, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useBoundaryClock } from "../../use-boundary-clock.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { isOwnRow, type OwnKeys } from "./holders-tape.ts";
import styles from "./coin-top-traders.module.css";

type Insights = NonNullable<HomeHoldersPage["insights"]>;
type Trader = NonNullable<Insights["public_traders"]>[number];

/**
 * The Checks card's New to Blast row. `settled`: the read has answered (or failed). A read that
 * answered without today's buyers draws no row (a check that did not load is not shown); while
 * it is on its way the row holds its place with a dash.
 */
export function BuyerMetric({ data, settled = false }: Readonly<{ data: Insights | null; settled?: boolean }>) {
  const buyers = data?.buyers_today;
  const midnight = buyers ? buyers.since_ms + 86_400_000 : null;
  const clock = useBoundaryClock(midnight, data?.through_ms ?? 0);
  if (settled && (!buyers || midnight === null || clock >= midnight)) return null;
  return <div data-state="none">
    <dt>New to Blast</dt>
    <dd><BuyerShare data={data} pending={!settled} /></dd>
  </div>;
}

export function BuyerShare({ data, pending = false }: Readonly<{ data: Insights | null; pending?: boolean }>) {
  const buyers = data?.buyers_today;
  const midnight = buyers ? buyers.since_ms + 86_400_000 : null;
  const clock = useBoundaryClock(midnight, data?.through_ms ?? 0);
  if (!buyers || midnight === null || clock >= midnight) {
    return pending ? <SkeletonLine label="Loading" /> : <><span aria-hidden="true">—</span><span className="sr">Unavailable</span></>;
  }
  // No buyers yet today is an answer, not a gap: it is written, never a dash.
  if (!buyers.wallets) return <span>No buyers today</span>;
  return <span title={`${buyers.new_to_blast} of ${buyers.wallets} buyers · since 00:00 UTC`}>
    {Math.round(1000 * buyers.new_to_blast / buyers.wallets) / 10}%
  </span>;
}

export function TraderPanel({ data, pending, fetching, message, retry, names, own }: Readonly<{
  data: Insights | null; pending: boolean; fetching: boolean; message: string; retry: () => void; names?: ReadonlyMap<string, string>; own?: OwnKeys;
}>) {
  const { amountsHidden } = useShellPrefs();
  if (pending) return <SkeletonRegion label="Loading top traders" className={styles.board}>
    {[1, 2, 3, 4, 5, 6, 7].map(n => <div className={styles.loading} key={n}><SkeletonText>Trader name</SkeletonText><SkeletonText>+$000.00</SkeletonText></div>)}
  </SkeletonRegion>;
  if (data?.public_traders) return <TraderResults data={data} hidden={amountsHidden ? own : undefined} names={names} />;
  return <div className={styles.retry} role="status">
    <DiagnosticText message={message} />
    <KitButton size="lg" disabled={fetching} onClick={retry}>Retry</KitButton>
  </div>;
}

/** `names`: a name for an unnamed wallet by address (the viewer's own wallets); the wallet still opens its own page. `hidden`: the rows without figures (the viewer's own, while they hide their balances). */
export function TraderResults({ data, hidden, names }: Readonly<{ data: Insights; hidden?: OwnKeys; names?: ReadonlyMap<string, string> }>) {
  const traders = data.public_traders;
  if (!traders) return null;
  if (!traders.length) return <EmptyState icon={<ChartLineIcon />} title="No ranked traders yet" />;
  return <div className={styles.board}>
    <div className={styles.columns} aria-hidden="true">
      <span>#</span><span>Trader</span><span>Bought</span><span>Sold</span><span>Holding</span><span>Profit</span>
    </div>
    <ol aria-label="Ranked by total profit">
      {traders.map((trader, i) => <TraderRow key={who(trader).key} trader={trader} rank={i + 1} hidden={isOwnRow(hidden, trader.actor)} names={names} />)}
    </ol>
  </div>;
}

/** A named trader opens its profile; an unnamed wallet shows its short address and opens its wallet page. */
function who({ actor }: Trader, names?: ReadonlyMap<string, string>) {
  if (actor.type === "account") return { key: actor.callsign, name: actor.callsign, avatar: actor.avatar_url, path: actor.path };
  return { key: actor.address, name: names?.get(actor.address) ?? actor.short, avatar: null, path: walletPagePath(actor.address) };
}

function multiple(trader: Trader) {
  const cents = (usd: string) => BigInt(usd.replace(".", ""));
  const bought = cents(trader.bought_usd);
  if (!bought) return "—";
  const value = cents(trader.sold_usd) + cents(trader.holding_usd);
  const hundredths = (100n * value + bought / 2n) / bought;
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, "0")}×`;
}

function TraderRow({ trader, rank, hidden, names }: Readonly<{ trader: Trader; rank: number; hidden: boolean; names?: ReadonlyMap<string, string> }>) {
  const { pnl_usd: pnl } = trader;
  const person = who(trader, names);
  const sign = pnl.startsWith("-") ? "−" : pnl === "0.00" ? "" : "+";
  const direction = sign === "−" ? "down" : "up";
  const amount = (usd: string) => hidden ? HIDDEN_AMOUNT : readableUsd(usd);
  return <li>
    <Link data-ui-row="" className={styles.row} href={person.path} prefetch={false}>
      <span className={styles.rank}>{rank}</span>
      <span className={styles.person}>
        <span className={styles.avatar}><AvatarBall name={person.name} src={person.avatar} tone={buyerTone(person.key)} size="xs" decorative /></span>
        <span className={styles.name} title={person.key}>{person.name}</span>
      </span>
      <span className={styles.figures}>
        <span className={styles.amount}><span>Bought </span>{amount(trader.bought_usd)}</span>
        <span className={styles.amount}><span>Sold </span>{amount(trader.sold_usd)}</span>
        <span className={styles.amount}><span>Holding </span>{amount(trader.holding_usd)}</span>
      </span>
      <span className={styles.result}>
        <strong data-dir={hidden || !sign ? undefined : direction}>
          <span className="sr">Profit </span>{hidden ? HIDDEN_AMOUNT : sign + readableUsd(pnl.replace(/^-/, ""))}
        </strong>
        <span className={styles.multiple}>{hidden ? HIDDEN_AMOUNT : multiple(trader)}</span>
      </span>
    </Link>
    <WalletFilter name={person.name} address={trader.actor.type === "address" && !hidden ? trader.actor.address : null} />
  </li>;
}
