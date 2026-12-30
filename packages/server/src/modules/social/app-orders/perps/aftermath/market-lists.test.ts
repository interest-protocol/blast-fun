import assert from "node:assert/strict";
import test from "node:test";

import { appMarketFundingSchema, appOrderBookSchema } from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { createAftermathApi } from "./api.ts";
import { bookView, cutBook, marketFundingView } from "./market-lists.ts";

const MARKET = "0xa97dacdd972a0414363290ec5752cb93ac47443c3e7710df145cc7f337575002";
/** Answers in the service's own shape, from calls on 27 December 2026. Accounts and transactions are changed. */
const api = (answer: unknown, asked: unknown[] = []) => createAftermathApi((async (_url: unknown, init?: RequestInit) => {
  asked.push(JSON.parse(String(init?.body)));
  return Response.json(answer);
}) as typeof fetch);

test("a funding rate is a share of the coin's price at that hour", () => {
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
  const view = appOrderBookSchema.parse(cutBook(bookView(MARKET, book, 50), 1_798_415_066_160, 20));
  assert.deepEqual(view.bids.map(({ sum_usd }) => sum_usd), ["56.13", "84.13"]);
  assert.equal(view.mid_price_usd, "0.561495");
  assert.equal(view.spread_bps, "6.9");
  assert.equal(bookView(MARKET, { ...book, asks: [] }, 1).mid_price_usd, null);
  assert.equal(cutBook(bookView(MARKET, book, 50), 1, 1).bids.length, 1);
});

test("an answer in another shape is an error, not an empty book", async () => {
  await assert.rejects(api({ orderbooks: [] }).book(MARKET), { name: "AftermathReadError" });
});
