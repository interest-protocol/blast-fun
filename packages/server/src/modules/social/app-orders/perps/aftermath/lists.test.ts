import assert from "node:assert/strict";
import test from "node:test";
import { fromBase64 } from "@mysten/sui/utils";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import {
  appFundingSchema, appMarketFundingSchema, appOrderBookSchema, appOrderEventsSchema, appWaitingOrdersSchema,
} from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { createAftermathApi, wholeMoments, type MarketEntry } from "./api.ts";
import { AFTERMATH_TYPES } from "@blast/core/modules/perps/aftermath/contract.ts";
import { bookView, fundingView, heldForOrders, marketFundingView, orderEventsView, readOrderNumber, waitingOrdersView } from "./lists.ts";
import { readOrderDetails } from "./order-details.ts";

const MARKET = "0xa97dacdd972a0414363290ec5752cb93ac47443c3e7710df145cc7f337575002";
const symbolOf = () => "SUI";
const event = (name: string) => `${AFTERMATH_TYPES}::events::${name}`;

/** Answers in the service's own shape, from calls on 27 December 2026. Accounts and transactions are changed. */
const api = (answer: unknown, asked: unknown[] = []) => createAftermathApi((async (_url: unknown, init?: RequestInit) => {
  asked.push(JSON.parse(String(init?.body)));
  return Response.json(answer);
}) as typeof fetch);
const orderRow = { timestamp: 1_798_415_066_160, txDigest: "aa", marketId: MARKET, side: 0, size: 476.9, price: 0.5598, slTp: null, stopOrder: null, orderId: null, pnl: null, fees: null };

test("a page gives back the moment it ends in, so the next one can't skip rows of it", () => {
  const rows = [3, 2, 2, 1, 1, 1].map((timestamp) => ({ timestamp }));
  assert.deepEqual(wholeMoments(rows, 7), { rows, next: null });
  assert.deepEqual(wholeMoments(rows, 6), { rows: rows.slice(0, 3), next: 2 });
  assert.deepEqual(wholeMoments(rows.slice(3), 3), { rows: rows.slice(3), next: 1 });
});

test("the order history says what happened, with money back as a fee below zero", async () => {
  const asked: { beforeTimestampCursor?: number }[] = [];
  const page = await api({ orders: [
    { ...orderRow, eventType: event("PostedOrder"), side: 1, orderId: "10393449013450172667049532894" },
    { ...orderRow, eventType: event("FilledMakerOrder"), size: 0, orderId: "5", pnl: 0, fees: 0 },
    { ...orderRow, eventType: event("FilledMakerOrder"), side: 1, size: 0.37, price: 796.5231, orderId: "14693257774497760552786379127318", pnl: 0, fees: -0.01473567735 },
    { ...orderRow, eventType: event("FilledTakerOrder"), txDigest: "bb", size: 1235.7, price: 0.58066, pnl: -13.532971944405062, fees: 0.3228847029 },
  ] }, asked).orderEvents(7n, 1_798_415_066_161);
  assert.equal(asked[0]!.beforeTimestampCursor, 1_798_415_066_161);
  const { events, next_cursor } = appOrderEventsSchema.parse(orderEventsView(page, symbolOf));
  assert.equal(next_cursor, null);
  assert.deepEqual(events.map(({ event_id, event: what, side, size_usd, fee_usd, profit_usd }) => [event_id, what, side, size_usd, fee_usd, profit_usd]), [
    ["aa:0", "placed", "sell", "266.97", null, null],
    ["aa:2", "filled", "sell", "294.71", "-0.01", "0.00"],
    ["bb:0", "filled", "buy", "717.52", "0.32", "-13.53"],
  ]);
  assert.equal(events[2]!.waiting_order_id, null);
});

test("an answer in another shape is an error, not an empty list", async () => {
  await assert.rejects(api({ orders: [{ ...orderRow, eventType: event("Something") }] }).orderEvents(7n, null), { name: "AftermathReadError" });
  await assert.rejects(api({ orderbooks: [] }).book(MARKET), { name: "AftermathReadError" });
});

test("funding: below zero is paid, and a tiny amount is not minus zero", async () => {
  const row = { eventType: event("SettledFunding"), timestamp: 1_798_412_401_034, txDigest: "aa", marketId: MARKET, collateralChange: 0, pnlUsd: null, fees: null };
  const page = await api({ collateralChanges: [{ ...row, collateralChangeUsd: 0.00925496000378333 }, { ...row, collateralChangeUsd: -0.01320958119513462 }, { ...row, collateralChangeUsd: -1.63e-7 }] }).fundingPayments(7n, null);
  assert.deepEqual(appFundingSchema.parse(fundingView(page, symbolOf)).payments.map(({ usd }) => usd), ["0.01", "-0.01", "0.00"]);
  const rates = marketFundingView([{ timestamp: 1_798_405_200_353, longFundingRate: -0.000042631925283825 }, { timestamp: 1_798_408_800_100, longFundingRate: 0.0001 }], [
    { timestamp: 1_798_401_600_000, open: 0.6, high: 0.6, low: 0.5, close: 0.5, volume: 1 }, { timestamp: 1_798_408_800_000, open: 9, high: 9, low: 9, close: 9, volume: 1 },
  ]);
  assert.deepEqual(appMarketFundingSchema.parse(rates).rates.map(({ bps_hour }) => bps_hour), ["-0.8526", "2.0000"]);
});

test("30 days of funding rates are asked in parts that don't overlap", async () => {
  const asked: { fromTimestamp: number; toTimestamp: number }[] = [];
  const day = 86_400_000;
  await api({ history: [] }, asked).marketFunding(MARKET, 0, 30 * day);
  assert.deepEqual(asked.map(({ fromTimestamp, toTimestamp }) => [fromTimestamp / day, (toTimestamp + 1) / day]), [[0, 10], [10, 20], [20, 30]]);
});

test("the book adds up from the best price, and an empty side has no middle", () => {
  const book = { bids: [{ size: 100, price: 0.5613 }, { size: 50, price: 0.56 }], asks: [{ size: 164.50853, price: 0.56169 }] };
  const view = appOrderBookSchema.parse(bookView(MARKET, book, 1_798_415_066_160, 20));
  assert.deepEqual(view.bids.map(({ sum_usd }) => sum_usd), ["56.13", "84.13"]);
  assert.equal(view.mid_price_usd, "0.561495");
  assert.equal(view.spread_bps, "6.9");
  assert.equal(bookView(MARKET, { ...book, asks: [] }, 1, 1).mid_price_usd, null);
  assert.equal(bookView(MARKET, book, 1, 1).bids.length, 1);
});

const BUY = 340282366910611976112465256363468512731n;
const SELL = 10393449013450172667049532894n;
const entry: MarketEntry = {
  marketId: MARKET, collateralUsd: 30, baseAssetAmount: 0, bidsQuantity: 100, asksQuantity: 0, leverage: 5,
  pendingOrders: [{ orderId: BUY, currentSize: 40_000_000_000n, initialSize: 100_000_000_000n }, { orderId: SELL, currentSize: 1_000_000_000n, initialSize: 1_000_000_000n }],
};

test("an order's number holds its side and price", () => {
  assert.deepEqual(readOrderNumber(BUY), { side: "buy", price: 559_800_000n });
  assert.deepEqual(readOrderNumber(SELL), { side: "sell", price: 563_430_000n });
});

test("held margin is what orders add to the position's need, and all of it without a position", () => {
  assert.equal(heldForOrders(entry, 0.5), 30);
  assert.equal(heldForOrders({ ...entry, pendingOrders: [], bidsQuantity: 0 }, 0.5), 30);
  assert.equal(heldForOrders({ ...entry, baseAssetAmount: 200 }, 0.5), 10);
  // A smaller order on the other side needs nothing more.
  assert.equal(heldForOrders({ ...entry, baseAssetAmount: 200, bidsQuantity: 0, asksQuantity: 100 }, 0.5), 0);
});

test("waiting orders show what is left, and one that was filled since is gone", () => {
  const at = `aftermath:${MARKET}`;
  const more = { account: 7n, left: 1n, reduceOnly: false, expiresAtMs: 2_000, clientId: "9" };
  const show = (nowMs: number, onChain: [string, typeof more][]) => appWaitingOrdersSchema.parse(waitingOrdersView({
    entries: [entry], markPrices: new Map([[MARKET, 0.5]]), onChain: new Map(onChain), ownOrderOf: (id) => (id === "9" ? "0f1c" : null), symbolOf, nowMs,
  }));
  const { orders, held } = show(1_000, [[`${at}:${BUY}`, more], [`${at}:${SELL}`, { ...more, reduceOnly: true, clientId: "8" }]]);
  assert.deepEqual(orders.map(({ direction, action, status, order_id, limit_price_usd, left_size, filled_bps }) => [direction, action, status, order_id, limit_price_usd, left_size, filled_bps]), [
    ["long", "limit_open", "partly_filled", "0f1c", "0.5598", "40", 6_000],
    ["long", "limit_close", "waiting", null, "0.56343", "1", 0],
  ]);
  assert.deepEqual(held, [{ market_id: at, usd: "30.00" }]);
  assert.deepEqual(show(2_000, [[`${at}:${BUY}`, more]]).orders.map(({ status }) => status), ["expired"]);
});

test("an order's end, kind, owner and rest come from the chain, in the order they were asked", async () => {
  // Bytes of a real order, with another account's number.
  const bytes = fromBase64("AQEAAAAAAAAAAL+I/W4AAAAAAflj7rmiAQAAAAA=");
  const client = { core: { simulateTransaction: async () => ({
    $kind: "Transaction", commandResults: [[], [bytes], [new Uint8Array([0])]].map((values) => ({ returnValues: values.map((value) => ({ bcs: value })), mutatedReferences: [] })),
  }) } } as unknown as ClientWithCoreApi;
  const found = await readOrderDetails(client, [{ marketId: MARKET, clearingHouse: { objectId: MARKET, initialSharedVersion: "7" }, numbers: [BUY, SELL] }]);
  assert.deepEqual([...found], [[`aftermath:${MARKET}:${BUY}`, { account: 1n, left: 476_700_000_000n, reduceOnly: false, clientId: null, expiresAtMs: 1_798_415_737_849 }]]);
  assert.equal((await readOrderDetails(client, [])).size, 0);
});

test("people who look at the same moment share one request, and an account that isn't known yet fails alone", async () => {
  const asked: string[][] = [];
  const transport = (async (_url: string, init: RequestInit) => {
    const { accountIds } = JSON.parse(init.body as string) as { accountIds: string[] };
    asked.push(accountIds);
    return accountIds.includes("9") ? new Response("Missing Account", { status: 404 }) : Response.json({ accounts: accountIds.toReversed().map((id) => ({ accountId: `${id}n`, positions: [{ ...entry, collateralUsd: Number(id), pendingOrders: [] }] })) });
  }) as unknown as typeof fetch;
  const { markets } = createAftermathApi(transport);
  const both = await Promise.all([markets(7n), markets(8n), markets(7n)]);
  assert.deepEqual([both.map(([one]) => one!.collateralUsd), asked], [[7, 8, 7], [["7", "8"]]]);
  const [known, fresh] = await Promise.allSettled([markets(7n), markets(9n)]);
  assert.deepEqual([known.status, fresh.status, asked.slice(1)], ["fulfilled", "rejected", [["7", "9"], ["7"], ["9"]]]);
});
