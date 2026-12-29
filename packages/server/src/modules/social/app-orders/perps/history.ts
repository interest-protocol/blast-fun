import { APP_PERP_VENUES, type AppPerpHistory, type AppPerpTrade, type AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { storedStop } from "@blast/core/modules/perps/aftermath/stops.ts";

import { createReadCache } from "../../read-cache.ts";
import type { OwnClose, RanStop } from "../store.ts";
import { wholeMoments, type AftermathApi, type Page } from "./aftermath/api.ts";
import type { SymbolOf } from "./aftermath/lists.ts";
import { priceText } from "./aftermath/shown.ts";
import { aftermathTrades, forcedTrades } from "./aftermath/trades.ts";
import type { ParchmentApi } from "./parchment/api.ts";
import { parchmentTrades, type ParchmentTrade } from "./parchment/trades.ts";

const NEXT_READ_MS = 15_000;
const WALLETS = 2_000;
const ROWS = 100;
/** Sui's clock and ours may differ by this much. */
const CLOCKS_MS = 10_000;

export type PerpHistoryDependencies = Readonly<{
  api: Pick<AftermathApi, "orderEvents" | "forcedCloses">;
  parchment: Pick<ParchmentApi, "history">;
  /** The number of the wallet's Aftermath account, or null before the first trade. */
  accountOf: (address: string, signal: AbortSignal) => Promise<bigint | null>;
  symbols: () => Promise<SymbolOf>;
  ownCloses: (person: string, transactionIds: readonly string[], positionIds: readonly string[]) => Promise<readonly OwnClose[]>;
  ranStops: (person: string, transactionIds: readonly string[]) => Promise<readonly RanStop[]>;
  now?: () => number;
}>;
type Source = Readonly<{ trades: readonly AppPerpTrade[]; /** Everything from this moment on is in it. Null: everything. */ next: number | null }>;

/** The person's finished trades at both venues as one list, by time. */
export function createPerpHistory({ api, parchment, accountOf, symbols, ownCloses, ranStops, now = Date.now }: PerpHistoryDependencies) {
  const wallets = createReadCache<readonly ParchmentTrade[]>(NEXT_READ_MS, WALLETS, now);

  async function readAftermath(person: string, address: string, before: number | null, signal: AbortSignal): Promise<Source> {
    const account = await accountOf(address, signal);
    if (account === null) return { trades: [], next: null };
    const [fills, forced, symbolOf] = await Promise.all([
      api.orderEvents(account, before, signal, ["FilledTakerOrder", "FilledMakerOrder"]), api.forcedCloses(account, before, signal), symbols(),
    ]);
    const ids = [...new Set(fills.rows.map(({ txDigest }) => txDigest))];
    const [own, stops] = ids.length === 0 ? [[], []] : await Promise.all([ownCloses(person, ids, []), ranStops(person, ids)]);
    const orders = new Map(own.map((close) => [close.transactionId, close]));
    const stopped = new Map(stops.flatMap((stop) => stop.transactionIds.map((id) => [id, stop] as const)));
    // A flip also opens, so its rows without a profit are not a close.
    const cut = forcedTrades(forced.rows, symbolOf);
    const closes = new Set([...own.filter(({ flips }) => !flips).map(({ transactionId }) => transactionId!), ...stopped.keys()]);
    // A close that Aftermath did itself is one trade, also when its service lists it as a filled order too.
    const theirs = new Set(cut.map(({ transaction_id, market_id }) => `${transaction_id} ${market_id}`));
    const trades = aftermathTrades(fills.rows, closes, symbolOf).filter(({ transaction_id, market_id }) => !theirs.has(`${transaction_id} ${market_id}`)).map((trade): AppPerpTrade => {
      const stop = stopped.get(trade.transaction_id);
      if (stop) {
        const { stopLoss, takeProfit } = storedStop(stop.ticket);
        const asked = stop.reached === "stop_loss" ? stopLoss : takeProfit;
        return {
          ...trade, ended_by: stop.reached,
          stop: asked === null ? null : { asked_usd: priceText(asked), reached_at_ms: stop.reachedAtMs, closed_at_ms: trade.closed_at_ms, average_price_usd: trade.average_price_usd! },
        };
      }
      const order = orders.get(trade.transaction_id);
      return order ? { ...trade, order_id: order.orderId, ended_by: "person" } : trade;
    });
    const ends = [fills, forced].flatMap(({ next }: Page<unknown>) => (next === null ? [] : [next]));
    return { trades: [...trades, ...cut], next: ends.length === 0 ? null : Math.max(...ends) };
  }

  const readParchment = (address: string) => wallets.read(address, async () => parchmentTrades(await parchment.history(address)));
  /** Parchment closes in a transaction of its own, so the person's order is found by its position and by when it ran. */
  async function withOwnOrders(person: string, trades: readonly ParchmentTrade[]): Promise<readonly AppPerpTrade[]> {
    const own = trades.length === 0 ? [] : await ownCloses(person, [], [...new Set(trades.map(({ positionId }) => positionId))]);
    return trades.map(({ positionId, trade }) => {
      const at = trade.closed_at_ms;
      const order = own.find((close) => close.positionId === positionId && close.approvedAtMs <= at + CLOCKS_MS && (close.settledAtMs === null || close.settledAtMs >= at - CLOCKS_MS));
      return order ? { ...trade, order_id: order.orderId, /* With the fee of the request, as the order showed it. */ profit_usd: order.profitUsd ?? trade.profit_usd } : trade;
    });
  }

  return async (person: string, address: string, before: number | null, signal: AbortSignal): Promise<AppPerpHistory> => {
    const missing = (venue: AppPerpVenue) => (error: unknown) => {
      signal.throwIfAborted();
      observeMetric("social.app_perps", { outcome: "history_unread", venue, error: errorLabel(error) });
      return null;
    };
    const [aftermath, atParchment] = await Promise.all([readAftermath(person, address, before, signal).catch(missing("aftermath")), readParchment(address).catch(missing("parchment"))]);
    // Older than this one venue has more to tell, so the other one waits for it.
    const from = aftermath?.next ?? 0;
    const rows = [
      ...(aftermath?.trades ?? []).map((trade) => ({ timestamp: trade.closed_at_ms, trade, positionId: null })),
      ...(atParchment ?? []).map(({ trade, positionId }) => ({ timestamp: trade.closed_at_ms, trade, positionId })),
    ].filter(({ timestamp }) => timestamp >= from && (before === null || timestamp < before)).sort((a, b) => b.timestamp - a.timestamp);
    const page = rows.length > ROWS ? wholeMoments(rows.slice(0, ROWS), ROWS) : { rows, next: aftermath?.next ?? null };
    const own = new Map((await withOwnOrders(person, page.rows.flatMap(({ trade, positionId }) => (positionId === null ? [] : [{ trade, positionId }])))).map((trade) => [trade.trade_id, trade]));
    const unavailable = APP_PERP_VENUES.filter((venue) => (venue === "aftermath" ? aftermath : atParchment) === null);
    return {
      complete: unavailable.length === 0, unavailable, trades: page.rows.map(({ trade }) => own.get(trade.trade_id) ?? trade),
      next_cursor: page.next === null ? null : String(page.next), next_read_ms: NEXT_READ_MS,
    };
  };
}
export type PerpHistory = ReturnType<typeof createPerpHistory>;
