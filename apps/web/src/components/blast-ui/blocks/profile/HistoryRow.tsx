import { venueName } from "@blast/core/lib/format.ts";
import { activityTime } from "./activity-time.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { atomsGrouped } from "@blast/core/web/format.ts";
import styles from "./Profile.module.css";

const labels = { trade_buy: "Bought", trade_sell: "Sold", presale_claim: "Claimed", presale_commit: "Committed", transfer_in: "Received", transfer_out: "Sent", reward_paid: "Reward paid" };

function quantityOf(event: HistoryEvent) {
  const tokens = event.coin_atoms && event.coin_atoms !== "0"
    ? (event.decimals === null ? event.coin_atoms + " atoms" : atomsGrouped(event.coin_atoms, event.decimals)) + " " + event.symbol : null;
  const quote = event.kind === "reward_paid" ? event.quote_atoms : event.refund_atoms;
  if (!quote || quote === "0") return tokens;
  const amount = event.quote_decimals == null ? quote + " atoms" : atomsGrouped(quote, event.quote_decimals);
  const unit = (event.quote_type && coreCoin(event.quote_type)?.symbol) || event.quote_symbol || event.quote_type?.split("::").at(-1);
  const payment = <>{event.kind === "presale_claim" ? "Refund " : ""}{amount} {unit}</>;
  return tokens ? <>{tokens}<small>+ {payment}</small></> : payment;
}

function eventUsd(event: HistoryEvent) {
  if (event.kind === "transfer_in" || event.kind === "transfer_out" || event.kind === "reward_paid" || event.kind === "presale_claim") {
    return quantityOf(event);
  }
  const amount = exactDecimal(event.usd_value);
  if (!amount) return null;
  const value = fixedExact(amount, 2);
  return value === "0.00" && amount.n > 0n ? "<$0.01" : "$" + groupDigits(value);
}

export function HistoryRow({ event, nowMs }: Readonly<{ event: HistoryEvent; nowMs: number }>) {
  const time = new Date(Number(event.timestamp_ms));
  const exact = time.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const venue = event.venue && venueName(event.venue);
  const detail = event.counterparty ? <CopyAddress inline
    label={event.kind === "transfer_in" ? "From" : "To"} copyLabel="Copy counterparty address" value={event.counterparty} />
    : event.settlement === "gross" ? "Gross · " + (venue ?? "Trade") : venue;
  return <li className={styles.historyRow}>
    <b>{labels[event.kind]} {event.symbol}</b>
    <span>{eventUsd(event)}</span>
    <small><time dateTime={time.toISOString()} title={exact}>{activityTime(time, nowMs)}</time> <CopyAddress inline label="Wallet" copyLabel="Copy wallet address" value={event.wallet} /></small>
    {detail ? <small>{detail}</small> : null}
  </li>;
}
