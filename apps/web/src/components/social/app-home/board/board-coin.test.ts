import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { LAUNCH_CURVE_SHAPE, LAUNCH_DEFAULT_RAISE_USD, LAUNCH_DEFAULT_START_MARKET_CAP_USD } from "@blast/core/modules/social/launch/model.ts";

import type { LiveStat } from "../app-home-live.ts";
import { liveFigures } from "../app-home-model.ts";
import { boardRankCoin, CURVE_SHARE, CURVE_VIRTUAL, realCapUsd, soldOut } from "./board-coin.ts";

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const near = (actual: number | null, expected: number) => assert.ok(actual !== null && Math.abs(actual / expected - 1) < .01, `${actual} should be about ${expected}`);

/** A coin on a curve: what the site shows, and what the coins people hold are really worth. */
function onCurve(virtual: number, money: number, target: number) {
  const worth = (virtual + money) ** 2 / virtual;
  return { shown: worth / CURVE_SHARE, money, full: money / target, real: worth * money / (virtual + money) };
}

const TODAY = Date.UTC(2026, 11, 20);
const FIRST_DAYS = Date.UTC(2026, 10, 20);

test("a coin with almost no real money in it is small, whatever the site shows", () => {
  near(realCapUsd({ shown: 4_331_459, money: 82.16, full: .1441, launchedMs: TODAY }), 82.2);
});

test("the real cap is right along the whole curve, for today's default launch and for the first one", () => {
  for (const full of [.05, .3, .37, .6, .99]) {
    for (const [virtual, launchedMs] of [[CURVE_VIRTUAL, TODAY], [1, FIRST_DAYS]] as const) {
      const { real, ...curve } = onCurve(3_000 * virtual, 3_000 * full, 3_000);
      near(realCapUsd({ ...curve, launchedMs }), real);
    }
  }
});

test("no money is worth nothing, and unknown money stays unknown", () => {
  assert.equal(realCapUsd({ shown: 1_586, money: 0, full: 0, launchedMs: TODAY }), 0);
  assert.equal(realCapUsd({ shown: 1_586, money: null, full: .2, launchedMs: TODAY }), null);
});

test("the default curve is the one launches use", () => {
  assert.equal(CURVE_VIRTUAL, LAUNCH_CURVE_SHAPE.virtual / LAUNCH_CURVE_SHAPE.raise);
  near(CURVE_SHARE, LAUNCH_DEFAULT_RAISE_USD * CURVE_VIRTUAL / LAUNCH_DEFAULT_START_MARKET_CAP_USD);
});

const row = (over: Partial<Record<keyof AppHomeCoin, unknown>> = {}) => ({
  coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, venue: "blast_curve", lifecycle: "live", presale_id: null, launch_id: "0x1",
  market_cap_usd: "1586.00", volume_usd: "240.00", price_usd: "0.0000016", curve: { lifecycle: "live", progress_bps: 2_500 },
  progress_bps: 2_500, launched_ms: NOW - HOUR, last_trade_ms: NOW - 60_000, holders: 4, spark: [],
  activity: { scope: "pool", window: "24h", from_ms: NOW - 24 * HOUR, to_ms: NOW, participants: 3, events: 7, buyers: 48, sellers: 1, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
  ...over,
} as unknown as AppHomeCoin);
const rank = (coin: AppHomeCoin, column: "new" | "graduated", stat?: Partial<LiveStat>) => {
  const live = stat as LiveStat | undefined;
  return boardRankCoin(coin, column, { figures: liveFigures(coin, { nowMs: NOW, stat: live }), stat: live, mine: 0, nowMs: NOW });
};

test("until somebody says how much money is in the curve, the cap is unknown and not the one the site shows", () => {
  assert.equal(rank(row(), "new")?.cap, null);
  assert.equal(rank(row({ progress_bps: 0 }), "new")?.cap, 0, "nobody bought yet");
  const cap = rank(row({ curve_liquidity: { usd: "300.00" } }), "new")?.cap;
  assert.ok(cap != null && cap >= 300 && cap < 1_586, `${cap}`);
});

test("a graduated coin keeps the cap the site shows, a raising sale gets no square", () => {
  assert.equal(rank(row({ venue: "bluefin", lifecycle: "migrated", curve: null, market_cap_usd: "91000.00" }), "graduated")?.cap, 91_000);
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
