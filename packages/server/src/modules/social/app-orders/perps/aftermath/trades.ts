import type { AppPerpTrade } from "@blast/core/modules/social/contracts/app-perps.ts";
import { addExact, divideExact, exactNumber, exactText, fixedExact, multiplyExact, ZERO_EXACT, type Exact } from "@blast/core/lib/exact-amount.ts";

import type { ForcedClose, OrderEvent } from "./api.ts";
import { marketKey, signed, type SymbolOf } from "./lists.ts";

const PRICE_PLACES = 9;
const sum = (values: readonly Exact[]) => values.reduce(addExact, ZERO_EXACT);
const exact = (value: number): Exact => exactNumber(value)!;

/**
 * The closes among an account's fills. One transaction can fill an order in several rows, which belong together. A flip has
 * one order that closes and one that opens, and only the first brings a profit or a loss. `closes` names the transactions
 * that only closed something, for one that ended with neither.
 */
export function aftermathTrades(fills: readonly OrderEvent[], closes: ReadonlySet<string>, symbolOf: SymbolOf): AppPerpTrade[] {
  const groups = Map.groupBy(fills.filter(({ size, pnl, txDigest }) => size > 0 && (closes.has(txDigest) || (pnl !== null && pnl !== 0))), ({ txDigest, marketId, side }) => `${txDigest}:${marketId}:${side}`);
  return [...groups].map(([id, rows]) => {
    const { timestamp, txDigest, marketId, side } = rows[0]!;
    const size = sum(rows.map((row) => exact(row.size)));
    const cost = sum(rows.map((row) => multiplyExact(exact(row.size), exact(row.price))));
    const fees = rows.reduce((total, row) => total + (row.fees ?? 0), 0);
    return {
      trade_id: `aftermath:${id}`, venue: "aftermath", market_id: marketKey(marketId), symbol: symbolOf(marketId), direction: side === "sell" ? "long" : "short",
      closed_at_ms: timestamp, opened_at_ms: null, transaction_id: txDigest, order_id: null, ended_by: rows.some(({ orderId }) => orderId !== null) ? "limit_order" : null,
      size: exactText(size), size_usd: fixedExact(cost, 2), average_price_usd: exactText(divideExact(cost, size, PRICE_PLACES)!),
      profit_usd: signed(rows.reduce((total, row) => total + (row.pnl ?? 0), -fees)), fees_usd: signed(fees), waiting_payout_usd: null, stop: null,
    };
  });
}

/** Closes that Aftermath did itself. Its history has their money, and neither their size nor their side. */
export function forcedTrades(rows: readonly ForcedClose[], symbolOf: SymbolOf): AppPerpTrade[] {
  return rows.filter(({ fees }) => fees?.liqor_fees_usd === undefined).map((row) => ({
    trade_id: `aftermath:${row.txDigest}:${row.marketId}:${row.eventType}`, venue: "aftermath", market_id: marketKey(row.marketId), symbol: symbolOf(row.marketId), direction: null,
    closed_at_ms: row.timestamp, opened_at_ms: null, transaction_id: row.txDigest, order_id: null, ended_by: row.eventType, size: null, size_usd: null, average_price_usd: null,
    profit_usd: signed(row.collateralChangeUsd), fees_usd: row.fees ? signed(row.fees.netFeesUsd) : null, waiting_payout_usd: null, stop: null,
  }));
}
