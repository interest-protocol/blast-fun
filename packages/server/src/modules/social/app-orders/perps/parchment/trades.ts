import type { AppPerpTrade } from "@blast/core/modules/social/contracts/app-perps.ts";

import { usdText } from "../../amounts.ts";
import { costText, priceText } from "../aftermath/shown.ts";
import { coins, marketKey, positionKey, signedUsd } from "./actions.ts";
import type { ApiHistoryRow } from "./api.ts";
import { MARKETS } from "./contracts.ts";
import { closeAt } from "./money.ts";

type Row<Kind extends ApiHistoryRow["kind"]> = Extract<ApiHistoryRow, { kind: Kind }>;
type Opened = Row<"open">;
type Closed = Row<"close" | "partial_close" | "liquidate">;
/** What closed, in atoms. */
type Money = Readonly<{ size: bigint; profit: bigint; fees: bigint }>;
/** `position_id` finds the person's own order. */
export type ParchmentTrade = Readonly<{ positionId: string; trade: AppPerpTrade }>;

const PPM = 1_000_000n;
/** Its wins pay every share here: the venue's own number for a win is used, and this one only for a loss. */
const WHOLE = { winShareBps: 10_000n, blastFeeBps: 0n };

/** `left` is what earlier parts left of the position. */
function wholeClose({ payload, longHoldFee }: Row<"close">, { payload: open }: Opened, left: Left): Money | null {
  const { size, margin } = left;
  if (payload.net > 0n) return { size, profit: payload.net, fees: payload.fee + (longHoldFee ?? 0n) + payload.builderAmount + size * open.closeFeePpm / PPM };
  if (payload.exitWad == null) return null;
  const { returns, venueFees } = closeAt({
    isLong: open.isLong, margin, size, winningSize: size, entryWad: open.entryWad, closeFeePpm: open.closeFeePpm, winFeeBps: open.winFeeBps, deadbandPpm: 0n, sizeCostPpm: 0n, winCurvePpm: 0n, longHoldBps: 0n, winLimit: null,
  }, payload.exitWad, WHOLE);
  // A win that its fee ate up pays nothing, whatever the price says.
  return { size, profit: returns < margin ? returns - margin : 0n, fees: venueFees };
}

function endOf(row: Closed): AppPerpTrade["ended_by"] {
  if (row.kind === "liquidate" || row.payload.exitKind === "liquidation") return "liquidated";
  if (row.payoutCap?.keeper) return "max_payout";
  if (row.payload.exitKind === "session") return "session_end";
  if (row.triggerKind == null) return "person";
  return /stop/i.test(row.triggerKind) ? "stop_loss" : /profit/i.test(row.triggerKind) ? "take_profit" : null;
}

type Left = Readonly<{ margin: bigint; size: bigint }>;
function moneyOf(row: Closed, open: Opened, left: Left): Money | null {
  if (row.kind === "liquidate") return { size: left.size, profit: -left.margin, fees: 0n };
  if (row.kind === "close") return wholeClose(row, open, left);
  const { marginClosed, notionalClosed, returned, net, queued, fees, fee, builderAmount } = row.payload;
  return {
    size: notionalClosed, profit: returned - marginClosed + (queued ? net : 0n),
    fees: fees ?? fee + (row.longHoldFee ?? 0n) + builderAmount + notionalClosed * open.payload.closeFeePpm / PPM,
  };
}

/** The price that the person asked for, when that is what closed it. */
function stopOf({ triggerPriceWad, triggerFiredAtMs, timestampMs }: Closed, ended: AppPerpTrade["ended_by"], price: string | null): AppPerpTrade["stop"] {
  if ((ended !== "stop_loss" && ended !== "take_profit") || triggerPriceWad == null || triggerFiredAtMs == null || price === null) return null;
  return { asked_usd: priceText(triggerPriceWad), reached_at_ms: triggerFiredAtMs, closed_at_ms: timestampMs, average_price_usd: price };
}

function tradeOf(row: Closed, open: Opened, left: Left): ParchmentTrade | null {
  const market = MARKETS.find(({ objectId }) => objectId === open.payload.marketId);
  if (!market) return null;
  const money = moneyOf(row, open, left);
  const size = money?.size ?? left.size;
  const price = row.payload.exitWad == null ? null : priceText(row.payload.exitWad);
  const ended = endOf(row);
  return {
    positionId: positionKey(row.payload.positionId),
    trade: {
      trade_id: `parchment:${row.id}`, venue: "parchment", market_id: marketKey(market.objectId), symbol: market.symbol, direction: open.payload.isLong ? "long" : "short",
      closed_at_ms: row.timestampMs, opened_at_ms: open.timestampMs, transaction_id: row.txDigest, order_id: null, ended_by: ended,
      size: coins(size, open.payload.entryWad), size_usd: usdText(size), average_price_usd: price,
      profit_usd: money && signedUsd(money.profit), fees_usd: money && costText(money.fees),
      waiting_payout_usd: row.kind !== "liquidate" && row.payload.queued ? usdText(row.payload.net) : null, stop: stopOf(row, ended, price),
    },
  };
}

/** Every close in a wallet's whole history, which comes newest first. */
export function parchmentTrades(rows: readonly ApiHistoryRow[]): readonly ParchmentTrade[] {
  const positions = new Map<bigint, Readonly<{ open: Opened; left: Left }>>();
  const trades: ParchmentTrade[] = [];
  for (const row of rows.toReversed()) {
    if (row.kind === "deposit" || row.kind === "withdraw") continue;
    const { positionId } = row.payload;
    if (row.kind === "open") {
      positions.set(positionId, { open: row, left: { margin: row.payload.margin, size: row.payload.notional } });
      continue;
    }
    // Without its opening nobody can say in which market it was.
    const position = positions.get(positionId);
    if (!position) continue;
    const { open, left } = position;
    const trade = tradeOf(row, open, left);
    if (trade) trades.push(trade);
    if (row.kind === "partial_close") positions.set(positionId, { open, left: { margin: left.margin - row.payload.marginClosed, size: left.size - row.payload.notionalClosed } });
  }
  return trades.toReversed();
}
