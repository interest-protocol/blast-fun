"use client";

import type { ReactNode } from "react";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HistoryLike } from "@blast/core/web/contracts/history.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { ago, atomsValue, NO_VALUE, qty, shortAddress, shortDollars } from "@blast/core/web/format.ts";
import { EXPLORER_NAMES } from "@blast/core/lib/explorer.ts";
import { ExternalIcon } from "../../Icons.tsx";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import { useDevicePrefs } from "../../device-prefs.ts";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import styles from "./HistoryRow.module.css";

function dayLabel(at: number, now: number) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (at >= today.getTime()) return "Today";
  today.setDate(today.getDate() - 1);
  return at >= today.getTime() ? "Yesterday" : "Earlier";
}

/** Compare adjacent timestamps across pagination, using the same local calendar as visits. */
export function HistoryHeader({ at, previous, now, tab }: Readonly<{
  at: number; previous?: number; now: number; tab: "coins" | "wallets" | "likes" | "transactions" | "theses";
}>) {
  const day = dayLabel(at, now);
  if (previous !== undefined && dayLabel(previous, now) === day) return null;
  return <div className={styles.group}>
    <h2 className={tab === "wallets" || tab === "likes" || tab === "theses" ? styles.wide : undefined}>{day}</h2>
    {tab === "wallets" && <span>Type</span>}
    {tab === "likes" && <span>Coin</span>}
    {tab === "coins" && <><span className={styles.cap}>Market cap</span><span>Since visit</span></>}
    {tab === "transactions" && <><span>Amount</span><span>Value</span></>}
  </div>;
}

export function HistoryTime({ at, now }: Readonly<{ at: number; now: number }>) {
  const timestamp = new Date(at).toISOString();
  return <time dateTime={timestamp} title={timestamp.slice(0, 16).replace("T", " ") + " UTC"}>{ago(at, now)}</time>;
}

export function HistoryAsset({ coin, time, action, peer }: Readonly<{
  coin: { key: string; coinType: string; symbol: string; iconUrl: string | null };
  time: ReactNode; action?: ReactNode; peer?: ReactNode;
}>) {
  return <HistoryIdentity mark={<CoinMark coin={coin} size={32} showInitial />} label={coin.symbol}>
    {time}{action}{peer}
  </HistoryIdentity>;
}

function HistoryIdentity({ mark, label, title = label, children }: Readonly<{
  mark: ReactNode; label: string; title?: string; children: ReactNode;
}>) {
  return <span className={styles.identity}>
    {mark}
    <span className={styles.name}>
      <b dir="auto" title={title}>{label}</b>
      <span className={styles.meta}>{children}</span>
    </span>
  </span>;
}

/** A visit or liked post uses both left columns for its name or preview. */
export function HistoryPerson({ name, label, title, time, author, detail }: Readonly<{
  name: string; label: string; title?: string; time: ReactNode; author?: string; detail: ReactNode;
}>) {
  return <>
    <span className={styles.wide}>
      <HistoryIdentity mark={<AvatarBall decorative name={name} size="sm" />} label={label} title={title}>
        {time}{author && <span className={styles.peer}>{author}</span>}
      </HistoryIdentity>
    </span>
    <strong>{detail}</strong>
  </>;
}

/** Resolve artwork by the post's own coin identity. Symbols can collide. */
export function LikedCoin({ symbol, artwork }: Pick<HistoryLike, "symbol" | "artwork">) {
  if (!symbol && !artwork) return NO_VALUE;
  const label = symbol ? "$" + symbol : "Coin";
  return <span className={styles.likedCoin} role="img" aria-label={label} title={label}>
    <CoinMark size={32} showInitial coin={{
      key: artwork?.presaleId ?? "unknown", coinType: artwork?.coinType ?? undefined,
      iconUrl: artwork?.iconUrl ?? null, symbol: symbol ?? undefined,
    }} />
  </span>;
}

/** What happened, in one word, and its colour: buys and rewards add, sells and sends take away, and what was claimed has its own. */
const SIDES = {
  trade_buy: ["Bought", "up"], trade_sell: ["Sold", "down"], presale_commit: ["Committed", null], presale_claim: ["Claimed", "claim"],
  transfer_in: ["Received", "up"], transfer_out: ["Sent", "down"], reward_paid: ["Reward", "up"],
} as const;

/** A short amount for a row (the CSV keeps every digit): `1,414.17`, `5.72M`; dust reads <0.01, never 0. */
function amountOf(atoms: string, decimals: number | null | undefined) {
  const units = atomsValue(atoms, decimals);
  if (units === null) return atoms + " atoms";
  return units > 0 && units < 0.01 ? "<0.01" : qty(units);
}

function tokensOf(event: HistoryEvent) {
  if (!event.coin_atoms || event.coin_atoms === "0") return null;
  return amountOf(event.coin_atoms, event.decimals ?? coreCoin(event.coin_type)?.decimals);
}

/** Commits and rewards use the quote asset. Claims can also refund part of the payment. */
function paymentOf(event: HistoryEvent) {
  const quote = event.kind === "reward_paid" || event.kind === "presale_commit" ? event.quote_atoms : event.refund_atoms;
  if (!quote || quote === "0") return null;
  const core = event.quote_type ? coreCoin(event.quote_type) : null;
  // A known coin's decimals stand in when the read has none (USDsui rewards).
  const amount = amountOf(quote, event.quote_decimals ?? core?.decimals);
  const unit = core?.symbol || event.quote_symbol || event.quote_type?.split("::").at(-1) || "quote";
  return (event.kind === "presale_claim" ? "Refund " : "") + amount + "\u00a0" + unit;
}

function usdOf(event: HistoryEvent) {
  const amount = exactDecimal(event.usd_value);
  if (!amount) return null;
  const value = fixedExact(amount, 2);
  return value === "0.00" && amount.n > 0n ? "<$0.01" : "$" + groupDigits(value);
}

function TransactionLink({ digest, children }: Readonly<{ digest: string; children: ReactNode }>) {
  const { explorer } = useDevicePrefs();
  const url = useExplorerUrl("tx", digest);
  if (!url) return <div className={styles.row}>{children}<span className={styles.explorer} /></div>;
  return <a className={styles.row} href={url} rel="noopener noreferrer" target="_blank">
    {children}
    <span className={styles.explorer}><ExternalIcon /><span className="sr-only">View transaction on {EXPLORER_NAMES[explorer]}</span></span>
  </a>;
}

function TransactionFigures({ event }: Readonly<{ event: HistoryEvent }>) {
  const usd = event.kind === "trade_buy" || event.kind === "trade_sell" || event.kind === "presale_commit" ? usdOf(event) : null;
  const tokens = tokensOf(event);
  const payment = paymentOf(event);
  return <>
    <span className={styles.amount}>
      {tokens ?? payment ?? NO_VALUE}
      {tokens && payment && <small>{payment}</small>}
    </span>
    <strong title={usd ?? undefined}>
      {usd && Number(event.usd_value) >= 1_000 ? <>
        <span className={styles.exact}>{usd}</span>
        <span className={styles.compact}>{shortDollars(Number(event.usd_value))}</span>
      </> : usd ?? NO_VALUE}
    </strong>
  </>;
}

/** Each transaction shares the coin list's day heading, icon, age and columns. Open a row to inspect the transaction. */
export function HistoryRow({ event, nowMs, previous, icon }: Readonly<{
  event: HistoryEvent; nowMs: number; previous?: string; icon?: string | null;
}>) {
  const at = Number(event.timestamp_ms);
  const [side, tone] = SIDES[event.kind];
  const coin = { key: event.coin_type, coinType: event.coin_type, symbol: event.symbol, iconUrl: icon ?? null };
  const peer = event.counterparty && <span className={styles.peer} title={event.counterparty}>
    <span>{event.kind === "transfer_in" ? "from " : "to "}</span>{shortAddress(event.counterparty, 4, 3)}
  </span>;
  return <li>
    <HistoryHeader at={at} previous={previous === undefined ? undefined : Number(previous)} now={nowMs} tab="transactions" />
    <TransactionLink digest={event.digest}>
      <span className={styles.coin}>
        <HistoryAsset coin={coin} time={<HistoryTime at={at} now={nowMs} />} peer={peer}
          action={<span className={styles.side} data-tone={tone ?? undefined}>{side}</span>} />
        <TransactionFigures event={event} />
      </span>
    </TransactionLink>
  </li>;
}

/**
 * History before its first read: rows drawn with the real row's grid, type and height, so the
 * first real row lands exactly where the first skeleton row was and nothing below it moves.
 */
export function HistorySkeleton({ label = "Reading history", count = 8 }: Readonly<{ label?: string; count?: number }>) {
  return (
    <SkeletonRegion className={styles.list} label={label} listPending>
      <div className={styles.group} aria-hidden="true"><SkeletonText>Today</SkeletonText><SkeletonText>Amount</SkeletonText><SkeletonText>Value</SkeletonText></div>
      {Array.from({ length: count }, (_, row) => (
        <div aria-hidden="true" className={styles.row} key={row}>
          <div className={styles.coin}>
            <span className={styles.identity}>
              <SkeletonBox className={styles.tileSkeleton} />
              <span className={styles.name}>
                <b><SkeletonText>COIN</SkeletonText></b>
                <span className={styles.meta}><SkeletonText>19h</SkeletonText><span className={styles.side}><SkeletonText>Bought</SkeletonText></span></span>
              </span>
            </span>
            <span className={styles.amount}><SkeletonText>5.72M</SkeletonText></span>
            <strong><SkeletonText>$48.72</SkeletonText></strong>
          </div>
          <span className={styles.explorer} />
        </div>
      ))}
    </SkeletonRegion>
  );
}
