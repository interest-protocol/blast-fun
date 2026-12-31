import assert from "node:assert/strict";
import test from "node:test";

import { coinStatsFrameSchema } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { liveCoinStats, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { flowOf } from "./coin-flow.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 30, 12, 4);
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const HOUR = 60 * MINUTE;

/** A launch's window as blast-infra sends it: quote atoms on each side. */
const LAUNCH = { buys: 5, sells: 2, trades: 7, volume_usd: "58", buy_quote: "25000000000", sell_quote: "4000000000", buyers: 4, sellers: 1, change_bps: "120" };
/** A listed coin's or a graduated presale's: dollars of each trade's own time. */
const LISTED = { buys: 9, sells: 2, trades: 11, volume_usd: "101", buy_usd: "100", sell_usd: "1", unpriced: 0, buyers: null, sellers: null, change_bps: "-35" };
type Sent = Record<string, unknown> | null;
/** Read as the page reads it: through the stream's own schema. */
function message(sent: Sent | Partial<Record<FlowWindow, Sent>>, top: Record<string, unknown> = {}): LiveCoinStats {
  const windows = sent && "5m" in sent ? sent : sent && Object.fromEntries(FLOW_WINDOWS.map((window) => [window, sent]));
  return liveCoinStats(coinStatsFrameSchema.parse({
    type: "coin_stats", coin: `0x${"a".repeat(64)}::moon::MOON`, pool_key: `cetus:0x${"1".repeat(64)}`, checkpoint: 200, timestamp_ms: NOW, cursor: "200:0:4294967295:0",
    provenance: {}, lifecycle: "live", quote_decimals: "9", quote_usd: { price: "200000000", expo: -8, publish_time: NOW / 1_000, age_ms: 0 }, windows, ...top,
  }));
}
const flow = (over: Partial<Parameters<typeof flowOf>[0]>) => flowOf({ stats: null, quote: "SUI", kind: "launch", now: NOW, ...over });
const DAY = { scope: "cetus_bluefin", count: 1_183, sides: { buys: 456, sells: 727 }, to_ms: NOW - 3 * MINUTE, market_checkpoint: 90 } as const;
const COUNTED = { trades: { buys: 456, sells: 727 }, asOf: clock(DAY.to_ms) };
const NOT_KNOWN = { move: null, trades: null };
/** A window the message of `NOW` cannot fill. */
const LACKS = { ...NOT_KNOWN, asOf: clock(NOW) };
const READING = { move: undefined, trades: undefined };

test("a launch shows its message's own windows, whole", () => {
  const all = flow({ stats: message(LAUNCH) });
  assert.deepEqual(Object.keys(all), [...FLOW_WINDOWS]);
  assert.deepEqual(all["5m"], {
    move: 120, trades: { buys: 5, sells: 2 }, unpriced: 0,
    dollars: { bought: 50, sold: 8, boughtText: "$50", soldText: "$8", netText: "Net +$42", buyers: 4, sellers: 1, pricedIn: "SUI" }, asOf: clock(NOW),
  });
  const graduated = flow({ stats: message(LAUNCH, { lifecycle: "migrated" }) })["24h"]!.dollars!;
  assert.deepEqual([graduated.bought, graduated.buyers, graduated.sellers], [50, null, null], "its wallets are the curve's alone");
});

test("a listed coin shows the DEXes' day alone, with its time, and nothing about the other windows", () => {
  assert.deepEqual(flow({ kind: "listed", day: DAY }), { "24h": COUNTED });
  assert.deepEqual(flow({ kind: "listed", day: DAY, stats: message(null) }), { "24h": COUNTED }, "today's message has no windows for it");
  assert.deepEqual(flow({ kind: "listed", day: { ...DAY, to_ms: NOW } }), { "24h": { ...COUNTED, asOf: clock(NOW) } }, "a count of this minute has its time too");
  assert.deepEqual(flow({ kind: "listed", waiting: true }), { "24h": { trades: undefined } });
  assert.deepEqual(flow({ kind: "listed", waiting: true, day: DAY }), { "24h": COUNTED }, "a count from before is shown meanwhile");
  assert.deepEqual(flow({ kind: "listed", day: DAY, now: null }), { "24h": { trades: undefined } }, "before the page has a clock");
});

// Reviewed at 6673b0020: the block went once the page had its clock, and Buy and Sell jumped up by its 128px.
test("a quiet listed coin keeps its block: no trades, or the time of the last count", () => {
  assert.deepEqual(flow({ kind: "listed", day: { ...DAY, count: 0, sides: { buys: 0, sells: 0 } } }), { "24h": { trades: { buys: 0, sells: 0 }, asOf: COUNTED.asOf } });
  assert.deepEqual(flow({ kind: "listed", day: { ...DAY, to_ms: NOW - 25 * HOUR } }), { "24h": { trades: null, asOf: date(NOW - 25 * HOUR) } });
  for (const day of [undefined, { ...DAY, sides: undefined }]) assert.deepEqual(flow({ kind: "listed", day }), { "24h": { trades: null } });
});

test("SUI and a coin from a presale have no block while nobody counts them", () => {
  for (const stats of [null, message(null)]) for (const now of [NOW, null]) for (const waiting of [true, false]) assert.deepEqual(flow({ kind: "other", stats, now, waiting }), {});
});

test("the server's windows for a listed coin or a graduated presale appear by themselves", () => {
  for (const kind of ["listed", "other"] as const) {
    const all = flow({ kind, day: kind === "listed" ? DAY : undefined, stats: message({ "5m": LISTED, "1h": LISTED, "6h": null, "24h": LISTED }, { lifecycle: null }) });
    assert.deepEqual(Object.keys(all), [...FLOW_WINDOWS]);
    assert.deepEqual(all["24h"], {
      move: -35, trades: { buys: 9, sells: 2 }, unpriced: 0,
      dollars: { bought: 100, sold: 1, boughtText: "$100", soldText: "$1", netText: "Net +$99", buyers: null, sellers: null, pricedIn: null }, asOf: clock(NOW),
    });
    assert.deepEqual(all["6h"], LACKS, "our record of its pools does not reach back that far");
  }
  const young = flow({ kind: "listed", day: DAY, stats: message({ "5m": LISTED, "24h": null }) });
  assert.deepEqual(young["24h"], { move: null, ...COUNTED }, "and the DEXes' day stands in for a day it lacks");
});

test("a launch keeps its place: it waits for the stream's first answer, then says what is not known", () => {
  assert.deepEqual(flow({ waiting: true })["5m"], READING);
  assert.deepEqual(flow({ now: null })["24h"], READING);
  assert.deepEqual(Object.values(flow({})), FLOW_WINDOWS.map(() => NOT_KNOWN));
  assert.deepEqual(flow({ stats: message({ "5m": null, "24h": LAUNCH }), waiting: true })["5m"], LACKS, "a message without it ends the wait");
});

// Reviewed at 6673b0020: for 75 seconds, and once the picked window had outlived its count, nothing said how old the figures were.
test("every window always says when it was counted, also when it has outlived the count", () => {
  const at = (ms: number) => FLOW_WINDOWS.map((window) => {
    const { move, trades, asOf } = flow({ stats: message(LAUNCH), now: NOW + ms })[window]!;
    assert.equal(move === null, trades === null, "the move goes with the trades");
    return `${trades ? trades.buys : "\u2014"} ${asOf}`;
  });
  const all = (figures: readonly (number | string)[], asOf: string) => figures.map((figure) => `${figure} ${asOf}`);
  for (const age of [0, 65_000, 80_000, 5 * MINUTE]) assert.deepEqual(at(age), all([5, 5, 5, 5], clock(NOW)));
  assert.deepEqual(at(5 * MINUTE + 1), all(["\u2014", 5, 5, 5], clock(NOW)));
  assert.deepEqual(at(6 * HOUR + 1), all(["\u2014", "\u2014", "\u2014", 5], clock(NOW)));
  // A time alone reads as today's: across midnight it is the day.
  assert.deepEqual(at(24 * HOUR), all(["\u2014", "\u2014", "\u2014", 5], date(NOW)));
  assert.deepEqual(at(24 * HOUR + 1), all(["\u2014", "\u2014", "\u2014", "\u2014"], date(NOW)));
});

test("a listed coin's day comes from the DEXes again once its last message has outlived it", () => {
  const all = flow({ kind: "listed", day: { ...DAY, to_ms: NOW + 25 * HOUR }, stats: message(LISTED), now: NOW + 25 * HOUR });
  assert.deepEqual([all["6h"], all["24h"]], [{ ...NOT_KNOWN, asOf: date(NOW) }, { move: null, trades: COUNTED.trades, asOf: clock(NOW + 25 * HOUR) }]);
});

test("a side that traded without a price has no dollars, and trades without one are named", () => {
  const day = (over: object, from: object = LISTED) => flow({ kind: "listed", stats: message({ ...from, ...over }) })["24h"]!;
  assert.equal(day({ sell_usd: null, unpriced: 2 }).dollars, null, "null is a side nobody priced");
  assert.equal(day({ sell_usd: "0" }).dollars, null, "sells for $0 have no price: never 100% buying");
  assert.deepEqual(day({ sell_usd: "0" }).trades, { buys: 9, sells: 2 });
  assert.equal(day({ sells: 0, sell_usd: "0" }).dollars?.sold, 0, "no sells are $0");
  const some = day({ unpriced: 1 });
  assert.deepEqual([some.unpriced, some.dollars?.sold], [1, 1]);
  assert.equal(day({}, { ...LAUNCH, sell_quote: null }).dollars, null);
});
