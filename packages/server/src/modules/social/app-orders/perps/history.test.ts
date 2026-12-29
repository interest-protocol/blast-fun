import assert from "node:assert/strict";
import test from "node:test";

import { appPerpHistorySchema } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { OwnClose, RanStop } from "../store.ts";
import type { ForcedClose, OrderEvent, Page } from "./aftermath/api.ts";
import { createPerpHistory } from "./history.ts";
import type { ApiHistoryRow } from "./parchment/api.ts";
import { MARKETS } from "./parchment/contracts.ts";

const AT = 1_798_400_000_000;
const MARKET = `0x${"a9".repeat(32)}`;
const WAD = 10n ** 18n;
const signal = AbortSignal.timeout(10_000);
const fill = (txDigest: string, ago: number, more: Partial<OrderEvent> = {}): OrderEvent => ({ timestamp: AT - ago, txDigest, marketId: MARKET, side: "sell", size: 10, price: 2, eventType: "filled", orderId: null, pnl: 1.5, fees: 0.01, ...more });
const forced = (txDigest: string, ago: number, more: Partial<ForcedClose> = {}): ForcedClose => ({ timestamp: AT - ago, txDigest, marketId: MARKET, collateralChangeUsd: -3.217, eventType: "liquidated", fees: { netFeesUsd: 0.2 }, ...more });
const page = <Row>(rows: readonly Row[], next: number | null = null): Page<Row> => ({ rows, next });
const parchmentRow = (id: bigint, ago: number, kind: "open" | "close"): ApiHistoryRow => ({
  id, kind, txDigest: `pa-${id}`, timestampMs: AT - ago, payload: {
    positionId: 7n, marketId: MARKETS[0]!.objectId, isLong: true, entryWad: 100n * WAD, margin: 20_000_000n, notional: 1_000_000_000n, winFeeBps: 300n, closeFeePpm: 40n,
    fee: 0n, net: 0n, queued: false, builderAmount: 0n, exitWad: 99n * WAD, exitKind: "close",
  },
}) as unknown as ApiHistoryRow;
const own = (more: Partial<OwnClose>): OwnClose => ({ orderId: "order-1", flips: false, transactionId: null, positionId: null, approvedAtMs: AT - 60_000, settledAtMs: null, profitUsd: null, ...more });

function world({ fills = page<OrderEvent>([]), ends = page<ForcedClose>([]), wallet = [], closes = [], stops = [], account = 7n }: Readonly<{
  fills?: Page<OrderEvent>; ends?: Page<ForcedClose>; wallet?: ApiHistoryRow[] | null; closes?: OwnClose[]; stops?: RanStop[]; account?: bigint | null;
}>) {
  const read = createPerpHistory({
    api: { orderEvents: async () => fills, forcedCloses: async () => ends },
    parchment: { history: async () => { if (!wallet) throw new Error("no answer"); return wallet; } },
    accountOf: async () => account, symbols: async () => () => "SUI", ownCloses: async () => closes, ranStops: async () => stops, now: () => AT,
  });
  return async (before: number | null = null) => appPerpHistorySchema.parse(await read("person", "0xada", before, signal));
}

test("only what closed is a trade, with the rows of one transaction together", async () => {
  const { trades, next_cursor, complete } = await world({
    fills: page([fill("mine", 10), fill("mine", 10, { size: 5, price: 2.3, pnl: 0.5, fees: 0.005 }), fill("opens", 20, { pnl: 0 }), fill("limit", 30, { side: "buy", pnl: -1, fees: -0.02, orderId: "9" }), fill("empty", 40, { size: 0 }), fill("cut", 25, { pnl: -3 })]),
    ends: page([forced("cut", 25), forced("other", 26, { fees: { netFeesUsd: -1, liqor_fees_usd: 1 } }), forced("adl", 27, { eventType: "reduced_by_venue", collateralChangeUsd: 4, fees: null })]),
    closes: [own({ transactionId: "mine" })],
  })();
  assert.deepEqual([complete, next_cursor], [true, null]);
  assert.deepEqual(trades.map(({ transaction_id, direction, ended_by, order_id, size, size_usd, average_price_usd, profit_usd, fees_usd }) => [transaction_id, direction, ended_by, order_id, size, size_usd, average_price_usd, profit_usd, fees_usd]), [
    ["mine", "long", "person", "order-1", "15", "31.50", "2.1", "1.99", "0.02"],
    ["cut", null, "liquidated", null, null, null, null, "-3.22", "0.20"],
    ["adl", null, "reduced_by_venue", null, null, null, null, "4.00", null],
    ["limit", "short", "limit_order", null, "10", "20.00", "2", "-0.98", "-0.02"],
  ]);
});

test("a close without profit or loss counts when the app made it, but not the opening side of a flip", async () => {
  const fills = page([fill("even", 10, { pnl: 0 }), fill("flip", 20, { size: 10, pnl: 2 }), fill("flip", 20, { size: 7, pnl: 0 })]);
  const { trades } = await world({ fills, closes: [own({ transactionId: "even" }), own({ orderId: "order-2", flips: true, transactionId: "flip" })] })();
  assert.deepEqual(trades.map(({ order_id, size }) => [order_id, size]), [["order-1", "10"], ["order-2", "10"]]);
});

test("a stop that ran shows the price that was asked and the one that it got", async () => {
  const ticket = { executor: `0x${"e7".repeat(32)}`, market: MARKET, direction: "long", stopLoss: "2100000000000000000", takeProfit: null, expiresAtMs: "1801002000000", salt: "11".repeat(16), fee: null };
  const { trades: [trade] } = await world({ fills: page([fill("ran", 10)]), stops: [{ transactionIds: ["tried", "ran"], reached: "stop_loss", reachedAtMs: AT - 1_000, ticket }] })();
  assert.equal(trade!.ended_by, "stop_loss");
  assert.deepEqual(trade!.stop, { asked_usd: "2.1", reached_at_ms: AT - 1_000, closed_at_ms: AT - 10, average_price_usd: "2" });
});

test("Parchment's close belongs to the order that ran at that time, with the order's own profit", async () => {
  const wallet = [parchmentRow(2n, 1_000, "close"), parchmentRow(1n, 50_000, "open")];
  const mine = own({ positionId: "parchment:7", approvedAtMs: AT - 4_000, settledAtMs: AT, profitUsd: "-10.05" });
  const { trades: [trade] } = await world({ wallet, closes: [own({ positionId: "parchment:7", settledAtMs: AT - 30_000 }), { ...mine, orderId: "order-2" }] })();
  assert.deepEqual([trade!.order_id, trade!.profit_usd, trade!.ended_by], ["order-2", "-10.05", "person"]);
});

test("pages never skip a row: the venue that has read less far sets the end", async () => {
  const wallet = [parchmentRow(2n, 900, "close"), parchmentRow(1n, 950, "open")];
  const read = world({ wallet, fills: page([fill("a", 100), fill("b", 500)], AT - 500), ends: page([forced("c", 700)], AT - 800) });
  const first = await read();
  assert.deepEqual([first.trades.map(({ transaction_id }) => transaction_id), first.next_cursor], [["a", "b"], String(AT - 500)]);
  const many = world({ fills: page(Array.from({ length: 150 }, (_, row) => fill(`tx-${row}`, Math.floor(row / 40) * 10))) });
  const cut = await many();
  assert.deepEqual([cut.trades.length, cut.next_cursor], [80, String(AT - 19)]);
  assert.equal((await many(AT - 19)).trades.length, 70, "the rest, with the whole moment that the first page left out");
});

test("a venue that doesn't answer is named, and a person who never traded has an empty list", async () => {
  const silent = await world({ wallet: null, fills: page([fill("a", 100)]) })();
  assert.deepEqual([silent.complete, silent.unavailable, silent.trades.length], [false, ["parchment"], 1]);
  assert.deepEqual((await world({ account: null })()).trades, []);
});
