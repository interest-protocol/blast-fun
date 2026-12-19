"use client";

import { activityTime } from "./activity-time.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { atomsValue, qty, shortAddress } from "@blast/core/web/format.ts";
import { EXPLORER_NAMES } from "@blast/core/lib/explorer.ts";
import { ExternalIcon } from "../../Icons.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import { useDevicePrefs } from "../../device-prefs.ts";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import styles from "./HistoryRow.module.css";

/** What happened, in one word, and its colour: buys and rewards add, sells and sends take away. */
const SIDES = {
  trade_buy: ["Buy", "up"], trade_sell: ["Sell", "down"], presale_commit: ["Commit", null], presale_claim: ["Claim", null],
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
  return amountOf(event.coin_atoms, event.decimals ?? coreCoin(event.coin_type)?.decimals) + "\u00a0" + event.symbol;
}

/** The payment beside the coin: a reward's quote coin or a presale refund. */
function paymentOf(event: HistoryEvent) {
  const quote = event.kind === "reward_paid" ? event.quote_atoms : event.refund_atoms;
  if (!quote || quote === "0") return null;
  const core = event.quote_type ? coreCoin(event.quote_type) : null;
  // A known coin's decimals stand in when the read has none (USDsui rewards).
  const amount = amountOf(quote, event.quote_decimals ?? core?.decimals);
  const unit = core?.symbol || event.quote_symbol || event.quote_type?.split("::").at(-1);
  return (event.kind === "presale_claim" ? "Refund " : "") + amount + "\u00a0" + unit;
}

function usdOf(event: HistoryEvent) {
  const amount = exactDecimal(event.usd_value);
  if (!amount) return null;
  const value = fixedExact(amount, 2);
  return value === "0.00" && amount.n > 0n ? "<$0.01" : "$" + groupDigits(value);
}

/** The right column leads with dollars; a move without a price leads with its amount. */
function figures(event: HistoryEvent) {
  const tokens = tokensOf(event);
  const payment = paymentOf(event);
  const usd = event.kind === "transfer_in" || event.kind === "transfer_out" || event.kind === "reward_paid" || event.kind === "presale_claim" ? null : usdOf(event);
  if (usd) return { lead: usd, line: tokens };
  return { lead: tokens ?? payment, line: tokens ? payment : null };
}

function Explorer({ digest }: Readonly<{ digest: string }>) {
  const { explorer } = useDevicePrefs();
  const url = useExplorerUrl("tx", digest);
  if (!url) return null;
  return <a aria-label={`View transaction on ${EXPLORER_NAMES[explorer]}`} className={styles.explorer} href={url} rel="noopener noreferrer" target="_blank"><ExternalIcon /></a>;
}

/**
 * One line of account history, shown rather than told: the coin's mark, what happened to it in a
 * coloured word, how much and when, and the transaction one tap away. The wallet is the reader's
 * own, so it is not repeated on every row (the CSV keeps it).
 */
export function HistoryRow({ event, nowMs, icon }: Readonly<{ event: HistoryEvent; nowMs: number; icon?: string | null }>) {
  const time = new Date(Number(event.timestamp_ms));
  const exact = time.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const [side, tone] = SIDES[event.kind];
  const { lead, line } = figures(event);
  const peer = event.counterparty ? `${event.kind === "transfer_in" ? "from" : "to"} ${shortAddress(event.counterparty)}` : null;
  return <li className={styles.row}>
    <Tile decorative loading="lazy" size="sm" symbol={event.symbol} src={icon ?? undefined} toneKey={event.coin_type} />
    <span className={styles.what}>
      <span className={styles.title}><b>{event.symbol}</b><span className={styles.side} data-tone={tone ?? undefined}>{side}</span></span>
      <small><time dateTime={time.toISOString()} title={exact}>{activityTime(time, nowMs)}</time>{peer ? <> · {peer}</> : null}</small>
    </span>
    <span className={styles.amount}>
      {lead ? <b>{lead}</b> : null}
      {line ? <small>{line}</small> : null}
    </span>
    <Explorer digest={event.digest} />
  </li>;
}

/**
 * History before its first read: rows drawn with the real row's grid, type and height, so the
 * first real row lands exactly where the first skeleton row was and nothing below it moves.
 */
export function HistorySkeleton({ label = "Reading history", count = 8 }: Readonly<{ label?: string; count?: number }>) {
  return (
    <SkeletonRegion className={styles.list} label={label} listPending>
      {Array.from({ length: count }, (_, row) => (
        <div aria-hidden="true" className={styles.row} key={row}>
          <SkeletonBox className={styles.tileSkeleton} />
          <span className={styles.what}>
            <span className={styles.title}><b><SkeletonText>COIN</SkeletonText></b><span className={styles.side}><SkeletonText>Buy</SkeletonText></span></span>
            <small><SkeletonText>2 days ago</SkeletonText></small>
          </span>
          <span className={styles.amount}>
            <b><SkeletonText>$48.72</SkeletonText></b>
            <small><SkeletonText>5.72M COIN</SkeletonText></small>
          </span>
          <span className={styles.explorer} />
        </div>
      ))}
    </SkeletonRegion>
  );
}
