"use client";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { NO_VALUE, shortAddress } from "@blast/core/web/format.ts";
import { CoinRow } from "../../CoinRow.tsx";
import { RowTime } from "../../DataList.tsx";
import { TransactionLink } from "../../TransactionLink.tsx";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { dollars, quantity } from "./trade-rows.ts";

/** What happened, in one word, and its colour: buys and rewards add, sells and sends take away, and what was claimed has its own. */
const SIDES = {
  trade_buy: ["Bought", "up"], trade_sell: ["Sold", "down"], presale_commit: ["Committed", null], presale_claim: ["Claimed", "claim"],
  transfer_in: ["Received", "up"], transfer_out: ["Sent", "down"], reward_paid: ["Reward", "up"],
} as const;

const PRICED: ReadonlySet<HistoryEvent["kind"]> = new Set(["trade_buy", "trade_sell", "presale_commit"]);

/** "20 KITE". An amount whose decimals nobody knows says its atoms, never a guess. */
function amountOf(atoms: string | null, decimals: number | null | undefined, symbol: string) {
  if (!atoms || atoms === "0") return null;
  return (quantity(atoms, decimals ?? null) ?? quantity(atoms, null, true)) + " " + symbol;
}

/** Commits and rewards use the quote asset. Claims can also refund part of the payment. */
function paymentOf(event: HistoryEvent) {
  const core = event.quote_type ? coreCoin(event.quote_type) : null;
  const claim = event.kind === "presale_claim";
  if (!claim && event.kind !== "reward_paid" && event.kind !== "presale_commit") return null;
  // A known coin's decimals stand in when the read has none (USDsui rewards).
  const amount = amountOf(claim ? event.refund_atoms : event.quote_atoms, event.quote_decimals ?? core?.decimals,
    core?.symbol || event.quote_symbol || event.quote_type?.split("::").at(-1) || "quote");
  return amount && claim ? "Refund " + amount : amount;
}

/** The row's figure, dollars first as in Trades, and the coins under it. */
export function historyFigures(event: HistoryEvent): Readonly<{ value: string | null; under: string | null }> {
  const usd = PRICED.has(event.kind) ? dollars(event.usd_value) : null;
  const coins = amountOf(event.coin_atoms, event.decimals ?? coreCoin(event.coin_type)?.decimals, event.symbol);
  const payment = paymentOf(event);
  return usd ? { value: usd, under: coins ?? payment } : { value: coins ?? payment, under: coins ? payment : null };
}

/** One thing the account did. The row opens its coin; the arrow opens the transaction. */
export function HistoryRow({ event, nowMs, icon }: Readonly<{ event: HistoryEvent; nowMs: number; icon?: string | null }>) {
  const [text, tone] = SIDES[event.kind];
  const { value, under } = historyFigures(event);
  const url = useExplorerUrl("tx", event.digest);
  const peer = event.counterparty;
  return <CoinRow
    action={url ? <TransactionLink href={url} label={`View the ${event.symbol} transaction`} /> : null}
    coin={{ type: event.coin_type, symbol: event.symbol, icon }}
    href={coinPagePath(event.coin_type)}
    note={under}
    sub={<><RowTime at={Number(event.timestamp_ms)} now={nowMs} />{peer
      ? <span title={peer}>{event.kind === "transfer_in" ? " · from " : " · to "}{shortAddress(peer, 4, 3)}</span> : null}</>}
    tag={{ text, tone }}
    value={value ?? NO_VALUE}
  />;
}
