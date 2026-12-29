import assert from "node:assert/strict";
import test from "node:test";

import { createParchmentApi } from "./api.ts";
import { MARKETS } from "./contracts.ts";
import { createMarketFacts } from "./market-facts.ts";

const NOW = 1_798_412_941_000;
const PUMP = MARKETS.find(({ symbol }) => symbol === "PUMP")!.objectId;

/** Parchment's answers of 27 December 2026, cut to one market. */
const market = {
  marketId: PUMP, symbol: "PUMP", status: "1n", enabled: true, delisted: false, opensPaused: false, closesPaused: false, oracleKilled: false, paramsStale: false, sessionState: null, sessionEndsAtMs: null,
  execFee: "5000n", openTakerFeeBps: "0n", winFeeBps: "300n", longOi: "0n", shortOi: "49750000n", maxLongOi: "25000000000n", maxShortOi: "25000000000n",
  longLockedExposure: "0n", shortLockedExposure: "49750000n", maxLongExposure: "10000000000000n", maxShortExposure: "10000000000000n",
  impact: { closeFeePpm: "40n", deadbandPpm: "20n", sizeCostFreeSkew: "2500000000n", sizeCostSkewScale: "75000000000000n", sizeCostMaxPpm: "500n", winCurveCPpm: "273n" },
  risk: { bustBufferWad: "750000000000000n", minLeverage: "50n", maxLeverage: "600n", minMargin: "900000n", minNotional: "45000000n", maxPositionNotional: "10000000000n", maxTxNotional: "10000000000n", maxAccountNotional: "1250000000000n" },
  timing: { minHoldMs: "10000n" }, price: { priceWad: "3403430000000000n", timestampMs: `${NOW}n`, maxAgeMs: "10000n", status: "live" },
};
const stats = { marketId: PUMP, volume24h: "99500000n", price24hAgoWad: "3400000000000000n", openInterestLong: "0n", openInterestShort: "49750000n" };
const limits = {
  enabled: true, poolCash: "24454321622n", sideBudget: "122271608110n", sides: [{ marketId: PUMP, isLong: false, committed: "19900000n", positions: "1n" }],
  params: { leverages: ["400n", "1000n"], multiplesBps: ["200000n", "500000n"], poolShareBps: "1000n" },
};

/** `extras` false: the day's numbers and the limits don't answer. */
function facts(change: object = {}, extras = true) {
  const given: Record<string, unknown> = { "/markets": { markets: [{ ...market, ...change }, { ...market, marketId: "0x1", risk: null }] }, ...(extras && { "/markets/stats": { markets: [stats] }, "/payout-cap": limits }) };
  const fetch = (async (url: URL | string) => {
    const path = new URL(String(url)).pathname.replace("/api/parchment", "");
    return given[path] ? Response.json({ data: given[path] }) : new Response("{}", { status: 404 });
  }) as typeof globalThis.fetch;
  return createMarketFacts(createParchmentApi({ fetch, now: () => NOW }), () => NOW)();
}

test("a market has its price, its day and its limits, and one that the app doesn't know is left out", async () => {
  const [first, ...rest] = await facts();
  assert.deepEqual([first!.market.symbol, first!.priceGoodUntilMs, first!.change24hBps, first!.volume24h, first!.longsCount, first!.shortsCount, first!.status, rest.length], ["PUMP", NOW + 10_000, 10, 99_500_000n, 0, 1, "open", 0]);
  assert.deepEqual([first!.minLeverage, first!.maxLeverage, first!.mostNew], [50, 600, { long: 10_000_000_000n, short: 10_000_000_000n }]);
});

test("a win pays at most a part of the pool, and so many times what was put in for each leverage", async () => {
  const [first] = await facts();
  assert.deepEqual([first!.winLimit, first!.countedAtMs], [{ most: 2_445_432_162n, steps: [{ leverage: 400, times: 20 }, { leverage: 1_000, times: 50 }] }, NOW]);
  assert.equal((await facts({}, false))[0]!.winLimit, null);
});

test("without the day's numbers and the limits the price still shows", async () => {
  const [first] = await facts({}, false);
  assert.deepEqual([first!.priceWad, first!.change24hBps, first!.volume24h, first!.longsCount], [3_403_430_000_000_000n, null, null, null]);
});

test("prices never wait for the limits of a win, however slow those are", async () => {
  let priceWad = 1n;
  const slow = Promise.withResolvers<never>();
  const api = createParchmentApi({ fetch: (async () => Response.json({ data: { markets: [market] } })) as unknown as typeof fetch, now: () => NOW });
  const [first] = await api.markets();
  const read = createMarketFacts({ markets: async () => [{ ...first!, price: { ...first!.price, priceWad } }], stats: async () => [], payoutLimits: () => slow.promise }, () => NOW);
  assert.equal((await read())[0]!.priceWad, 1n);
  priceWad = 2n;
  const began = performance.now();
  assert.equal((await Promise.race([read(), new Promise<never>((_, reject) => { setTimeout(() => reject(new Error("waited")), 1_000).unref(); })]))[0]!.priceWad, 2n);
  assert.ok(performance.now() - began < 1_000);
});

test("a market says when it is closed, paused, or only lets people out", async () => {
  const status = async (change: object) => (await facts(change))[0]!.status;
  assert.deepEqual(await Promise.all([{ closesPaused: true }, { oracleKilled: true }, { sessionState: "closed" }, { opensPaused: true }, { delisted: true }].map(status)), ["paused", "paused", "closed", "close_only", "close_only"]);
});

test("an old price is marked, and says nothing about the day", async () => {
  const [first] = await facts({ price: { ...market.price, timestampMs: `${NOW - 10_001}n` } });
  assert.deepEqual([first!.priceGoodUntilMs, first!.change24hBps], [null, null]);
});

test("no more candles than asked, oldest first, and an answer that is too large is refused", async () => {
  const candle = (timeMs: number) => ({ timeMs: `${timeMs}n`, openWad: "1n", highWad: "1n", lowWad: "1n", closeWad: "1n" });
  const answer = (body: BodyInit) => createParchmentApi({ fetch: (async () => new Response(body)) as unknown as typeof globalThis.fetch });
  const three = JSON.stringify({ data: { candles: [3, 1, 2].map(candle) } });
  assert.deepEqual((await answer(three).candles(PUMP, "1m", 2)).map(({ timeMs }) => timeMs), [2, 3]);
  await assert.rejects(answer(`${three}${" ".repeat(2 * 1_024 * 1_024)}`).candles(PUMP, "1m", 2), /too large/);
});
