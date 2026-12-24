import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { LAUNCH_CURVE_SHAPE, LAUNCH_DEFAULT_RAISE_USD, LAUNCH_DEFAULT_START_MARKET_CAP_USD, LAUNCH_FIRST_CURVE_SHAPE } from "@blast/core/modules/social/launch/model.ts";

import type { LiveStat } from "../app-home-live.ts";
import { liveFigures } from "../app-home-model.ts";
import { boardRankCoin, CURVE, FIRST_CURVE, realCapUsd, soldOut, worthOf } from "./board-coin.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const near = (actual: number | null, expected: number) => assert.ok(actual !== null && Math.abs(actual / expected - 1) < .01, `${actual} should be about ${expected}`);

/** A coin on a curve with $3,000 to raise: what the site shows, and what the coins people hold are really worth. */
function onCurve({ virtual, share }: typeof CURVE, full: number) {
  const [start, money] = [3_000 * virtual, 3_000 * full];
  const worth = (start + money) ** 2 / start;
  return { shown: worth / share, money, bps: Math.floor(full * 10_000), real: worth * money / (start + money) };
}

test("the real cap is right along the whole curve, for today's default launch and for the first one", () => {
  for (const shape of [CURVE, FIRST_CURVE]) {
    for (const full of [.0007, .05, .3, .37, .6, .99, 1]) {
      const { real, ...look } = onCurve(shape, full);
      near(realCapUsd(look, shape), real);
    }
  }
});

test("a curve somebody set up their own way gets no made-up cap", () => {
  for (const [shown, money, bps] of [[4_331_459, 82.16, 1_441], [5_382, 900, 4_934]] as const) {
    for (const shape of [CURVE, FIRST_CURVE]) assert.equal(realCapUsd({ shown, money, bps }, shape), null, `${shown}`);
  }
});

test("the default curves are the ones launches use", () => {
  assert.equal(CURVE.virtual, LAUNCH_CURVE_SHAPE.virtual / LAUNCH_CURVE_SHAPE.raise);
  assert.equal(FIRST_CURVE.virtual, LAUNCH_FIRST_CURVE_SHAPE.virtual / LAUNCH_FIRST_CURVE_SHAPE.raise);
  near(CURVE.share, LAUNCH_DEFAULT_RAISE_USD * CURVE.virtual / LAUNCH_DEFAULT_START_MARKET_CAP_USD);
});

const row = (over: Partial<Record<keyof AppHomeCoin, unknown>> = {}) => ({
  coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, venue: "blast_curve", lifecycle: "live", presale_id: null, launch_id: "0x1",
  market_cap_usd: "1586.00", volume_usd: "240.00", price_usd: "0.0000016", curve: { lifecycle: "live", progress_bps: 2_500 },
  progress_bps: 2_500, launched_ms: NOW - HOUR, last_trade_ms: NOW - 60_000, holders: 4, spark: [],
  activity: { scope: "pool", window: "24h", from_ms: NOW - 24 * HOUR, to_ms: NOW, participants: 3, events: 7, buyers: 48, sellers: 1, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
  ...over,
} as unknown as AppHomeCoin);
function facts(coin: AppHomeCoin, live?: Partial<LiveStat>) {
  const stat = live as LiveStat | undefined;
  const figures = liveFigures(coin, { nowMs: NOW, stat });
  return { figures, stat, worth: worthOf(coin, figures, stat), mine: 0, nowMs: NOW };
}
const worth = (coin: AppHomeCoin, live?: Partial<LiveStat>) => facts(coin, live).worth;
const rank = (coin: AppHomeCoin, column: "new" | "graduated", live?: Partial<LiveStat>) => boardRankCoin(coin, column, facts(coin, live));
/** The row's market cap is today's default curve a quarter of the way: with this much money in it. */
const QUARTER = { usd: "315.40" };

test("nobody knows what a coin is worth until somebody says how much money is in its curve", () => {
  assert.equal(worth(row()), null);
  assert.equal(worth(row({ progress_bps: 0 })), null, "no progress is no proof of no money");
  assert.deepEqual(worth(row({ progress_bps: 0, curve_liquidity: { usd: "0.00" } })), { usd: 0, is: "cap" });
});

test("a coin is worth its real cap, and where nobody can know that, the money in its curve", () => {
  const known = worth(row({ curve_liquidity: QUARTER }));
  assert.equal(known?.is, "cap");
  near(known.usd, 538.8);
  assert.deepEqual(worth(row({ curve_liquidity: { usd: "82.16" }, market_cap_usd: "4331459.00" })), { usd: 82.16, is: "liquidity" }, "a curve of its own");
  assert.deepEqual(worth(row({ curve_liquidity: QUARTER, market_cap_usd: null, price_usd: null })), { usd: 315.4, is: "liquidity" }, "no market cap yet");
});

test("the money, the market cap and the progress are from one moment: a trade between them is no other curve", () => {
  const { shown, money, bps, real } = onCurve(CURVE, .5);
  const frame = { atMs: NOW - 1_000, checkpoint: 2, lifecycle: "live", marketCapUsd: shown.toFixed(2), progressBps: bps, windows: {} };
  const read = row({ curve_liquidity: QUARTER, price_as_of_ms: NOW - 60_000 });
  near(worth(read, { ...frame, liquidityUsd: money.toFixed(2) })?.usd ?? null, real);
  near(worth(read, frame)?.usd ?? null, 538.8);
  near(worth(row(), { atMs: 0, checkpoint: 0, lifecycle: null, marketCapUsd: null, progressBps: null, windows: {}, liquidityUsd: QUARTER.usd })?.usd ?? null, 538.8);
});

test("a graduated coin keeps the cap the site shows, a raising sale gets no square", () => {
  const graduated = row({ venue: "bluefin", lifecycle: "migrated", curve: null, market_cap_usd: "91000.00" });
  assert.deepEqual([worth(graduated), rank(graduated, "graduated")?.cap], [{ usd: 91_000, is: "cap" }, 91_000]);
  const leaving = { atMs: NOW, checkpoint: 2, lifecycle: "migrated", marketCapUsd: "19000.00", progressBps: 10_000, windows: {}, liquidityUsd: null };
  assert.deepEqual(worth(row({ curve_liquidity: QUARTER }), leaving), { usd: 19_000, is: "cap" }, "the feed knows first");
  assert.equal(rank(row({ curve: null, presale_id: "0x5" }), "new"), null);
});

test("a coin sold to the last one is no longer yours before the wallet is read again", () => {
  assert.equal(soldOut({ balance: "500" }, { held: false, readAt: 0 }), true);
  assert.equal(soldOut({ balance: "500" }, { held: true, readAt: 0 }), false);
  assert.equal(soldOut({ balance: "500" }, { held: false }), false, "nobody read the wallet to the end yet");
  assert.equal(soldOut({ balance: "0" }, { held: false, readAt: 0 }), false, "there is some to claim");
});

test("busy counts the last hour from the feed, and an hour later no more", () => {
  const stat = (atMs: number) => ({ atMs, checkpoint: 1, lifecycle: "live", windows: { "1h": { volumeUsd: "500.00", changeBps: 0, atMs, untilMs: atMs + HOUR } }, flow: { "1h": [9, 2, "100.00"] as const }, flowAtMs: atMs });
  assert.deepEqual(rank(row(), "new", stat(NOW - 60_000))?.hour, { usd: 510, buyers: 11 });
  assert.deepEqual(rank(row(), "new", stat(NOW - 2 * HOUR))?.hour, { usd: 10, buyers: 2 }, "only the day's average hour is left");
});
