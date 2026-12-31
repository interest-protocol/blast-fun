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

/** A launch's window as a server before blast-infra#451 sends it: quote atoms on each side, and no word on trades without a price. */
const LAUNCH = { buys: 5, sells: 2, trades: 7, volume_usd: "58", buy_quote: "25000000000", sell_quote: "4000000000", buyers: 4, sellers: 1, change_bps: "120" };
/** A listed coin's or a graduated presale's, and every coin's after it: dollars of each trade's own time. */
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
const flow = (over: Partial<Parameters<typeof flowOf>[0]>) => flowOf({ stats: null, quote: "SUI", now: NOW, ...over });
const DAY = { scope: "cetus_bluefin", count: 1_183, sides: { buys: 456, sells: 727 }, to_ms: NOW - 3 * MINUTE, market_checkpoint: 90 } as const;
const COUNTED = { trades: { buys: 456, sells: 727 }, asOf: clock(DAY.to_ms) };
const NOT_KNOWN = { move: null, trades: null };
/** A window the message of `NOW` cannot fill. */
const LACKS = { ...NOT_KNOWN, asOf: clock(NOW) };
const READING = { move: undefined, trades: undefined };
/** All four windows on their way, or without an answer. */
const every = (reading: object) => Object.fromEntries(FLOW_WINDOWS.map((window) => [window, reading]));
const READ = every(READING);

test("a launch shows its message's own windows, whole", () => {
  const all = flow({ stats: message(LAUNCH), onCurve: true });
  assert.deepEqual(Object.keys(all), [...FLOW_WINDOWS]);
  assert.deepEqual(all["5m"], {
    move: 120, trades: { buys: 5, sells: 2 }, unpriced: undefined,
    dollars: { boughtText: "$50", soldText: "$8", net: { bought: 50, sold: 8, text: "Net +$42" }, buyers: 4, sellers: 1, pricedIn: "SUI" }, asOf: clock(NOW),
  });
  const graduated = flow({ stats: message(LAUNCH) })["24h"]!.dollars!;
  assert.deepEqual([graduated.net?.bought, graduated.buyers, graduated.sellers], [50, null, null], "its wallets are the curve's alone");
});

test("a listed coin shows the DEXes' day alone, with its time, and nothing about the other windows", () => {
  assert.deepEqual(flow({ day: DAY }), { "24h": COUNTED });
  assert.deepEqual(flow({ day: DAY, stats: message(null) }), { "24h": COUNTED }, "today's message has no windows for it");
  assert.deepEqual(flow({ day: { ...DAY, to_ms: NOW } }), { "24h": { ...COUNTED, asOf: clock(NOW) } }, "a count of this minute has its time too");
  assert.deepEqual(flow({ waiting: true }), READ);
  assert.deepEqual(flow({ waiting: true, day: DAY }), { "24h": COUNTED }, "a count from before is shown meanwhile");
  assert.deepEqual(flow({ day: DAY, now: null }), READ, "before the page has a clock");
});

// Reviewed at 6673b0020: the block went once the page had its clock, and Buy and Sell jumped up by its 128px.
test("a quiet listed coin keeps its block: no trades, or the time of the last count", () => {
  assert.deepEqual(flow({ day: { ...DAY, count: 0, sides: { buys: 0, sells: 0 } } }), { "24h": { trades: { buys: 0, sells: 0 }, asOf: COUNTED.asOf } });
  assert.deepEqual(flow({ day: { ...DAY, to_ms: NOW - 25 * HOUR } }), { "24h": { trades: null, asOf: date(NOW - 25 * HOUR) } });
  for (const day of [undefined, { ...DAY, sides: undefined }]) assert.deepEqual(flow({ day }), every(NOT_KNOWN), "a total without its two sides is no count of buys");
});

test("the server's windows for a listed coin or a graduated presale appear by themselves", () => {
  for (const day of [DAY, undefined]) {
    const all = flow({ day, stats: message({ "5m": LISTED, "1h": LISTED, "6h": null, "24h": LISTED }, { lifecycle: null }) });
    assert.deepEqual(Object.keys(all), [...FLOW_WINDOWS]);
    assert.deepEqual(all["24h"], {
      move: -35, trades: { buys: 9, sells: 2 }, unpriced: 0,
      dollars: { boughtText: "$100", soldText: "$1", net: { bought: 100, sold: 1, text: "Net +$99" }, buyers: null, sellers: null, pricedIn: null }, asOf: clock(NOW),
    });
    assert.deepEqual(all["6h"], LACKS, "our record of its pools does not reach back that far");
  }
  const young = flow({ day: DAY, stats: message({ "5m": LISTED, "24h": null }) });
  assert.deepEqual(young["24h"], LACKS, "and the DEXes' day, of another time, never stands in for one it lacks");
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

// Reviewed at b2ac397d2: 5m, 1h and 6h said 3, 20 and 61 buys, and 24h, from an older count of the DEXes, 1.
test("every window is of one count: the DEXes' day never stands beside a message's windows", () => {
  const younger = { ...DAY, sides: { buys: 1, sells: 0 }, to_ms: NOW + 25 * HOUR };
  const stats = message({ "5m": { ...LISTED, buys: 3 }, "1h": { ...LISTED, buys: 20 }, "6h": { ...LISTED, buys: 61 }, "24h": null });
  assert.deepEqual(Object.values(flow({ stats, day: younger })).map((window) => window.trades?.buys), [3, 20, 61, undefined]);
  assert.deepEqual(flow({ day: younger, stats: message(LISTED), now: NOW + 25 * HOUR }), every({ ...NOT_KNOWN, asOf: date(NOW) }), "nor once they are all outlived");
});

// Reviewed at b2ac397d2: $310 bought and sells without a price hid the $310 too.
test("a side that traded without a price has no dollars, the other keeps its own, and neither makes a net", () => {
  const day = (over: object, from: object = LISTED) => flow({ stats: message({ ...from, ...over }) })["24h"]!;
  const sides = (over: object, from?: object) => { const { dollars } = day(over, from); return dollars && [dollars.boughtText, dollars.soldText, dollars.net?.text ?? null]; };
  assert.deepEqual(sides({ sell_usd: null, unpriced: 2 }), ["$100", null, null], "null is a side with a trade nobody priced");
  assert.deepEqual(sides({ buy_usd: null, unpriced: 1 }), [null, "$1", null]);
  assert.equal(sides({ buy_usd: null, sell_usd: null, unpriced: 2 }), null);
  assert.deepEqual(sides({ sell_usd: "0" }), ["$100", null, null], "sells for $0 have no price: never 100% buying");
  assert.deepEqual(day({ sell_usd: "0" }).trades, { buys: 9, sells: 2 });
  assert.equal(day({ sells: 0, sell_usd: "0" }).dollars?.net?.sold, 0, "no sells are $0");
  const some = day({ unpriced: 1 });
  assert.deepEqual([some.unpriced, some.dollars], [1, null], "which side is short is not said");
  assert.deepEqual(sides({}, { ...LAUNCH, sell_quote: null }), ["$50", null, null]);
});

// The next three are blast-infra#451's own example messages (/v1 `ws_coin_stats.json`), cut to what the block reads.
test("a launch's dollars are of each trade's own time once the server sends them, and never of two rules", () => {
  const sent = {
    volume_quote: "52000000000", volume_usd: "179.5092", buys: 14, sells: 4, trades: 18, net_quote_flow: "40000000000", buyers: 11, sellers: 4,
    buy_quote: "46000000000", sell_quote: "6000000000", buy_usd: "158.7966", sell_usd: "20.7126", unpriced: 0, change_bps: "1630",
  };
  assert.deepEqual(flow({ stats: message(sent), onCurve: true })["1h"], {
    move: 1630, trades: { buys: 14, sells: 4 }, unpriced: 0, asOf: clock(NOW),
    dollars: { boughtText: "$158.80", soldText: "$20.71", net: { bought: 158.7966, sold: 20.7126, text: "Net +$138.08" }, buyers: 11, sellers: 4, pricedIn: null },
  });
  const unpriced = flow({ stats: message({ ...sent, sell_usd: null, unpriced: 1 }) })["1h"]!;
  assert.deepEqual([unpriced.dollars?.boughtText, unpriced.dollars?.soldText, unpriced.dollars?.net, unpriced.unpriced, unpriced.trades], ["$158.80", null, null, 1, { buys: 14, sells: 4 }], "the side without a price is not filled in from the SUI price");
});

test("a listed coin's four windows: one it lacks is a dash, one with an unpriced sell has the dollars bought alone", () => {
  const none = { volume_quote: null, net_quote_flow: null, buyers: null, sellers: null, buy_quote: null, sell_quote: null };
  const stats = message({
    "5m": { ...none, volume_usd: "49.25", buys: 3, sells: 1, trades: 4, buy_usd: "41.2", sell_usd: "8.05", unpriced: 0, change_bps: "35" },
    "1h": { ...none, volume_usd: "585.5", buys: 20, sells: 14, trades: 34, buy_usd: "310", sell_usd: null, unpriced: 1, change_bps: "-120" },
    "6h": { ...none, volume_usd: "1840.2", buys: 61, sells: 58, trades: 119, buy_usd: "900.75", sell_usd: null, unpriced: 1, change_bps: "-310" },
    "24h": null,
  }, { lifecycle: null, quote_usd: null });
  const all = flow({ stats });
  assert.deepEqual([all["5m"]!.dollars?.net?.text, all["5m"]!.dollars?.pricedIn], ["Net +$33.15", null]);
  assert.deepEqual(all["1h"], { move: -120, trades: { buys: 20, sells: 14 }, dollars: { boughtText: "$310", soldText: null, net: null, buyers: null, sellers: null, pricedIn: null }, unpriced: 1, asOf: clock(NOW) });
  assert.deepEqual(all["24h"], LACKS, "a window the server cannot fill is not zero");
});

test("SUI's message is read like a listed coin's, and an empty day is no trades and $0", () => {
  const empty = { buys: 0, sells: 0, buyers: null, trades: 0, buy_usd: "0", sellers: null, sell_usd: "0", unpriced: 0, buy_quote: "0", change_bps: null, sell_quote: "0", volume_usd: null, volume_quote: "0", net_quote_flow: null };
  const stats = message({ "5m": empty, "1h": empty, "6h": empty, "24h": { ...empty, change_bps: "0" } }, {
    coin: `0x${"2".padStart(64, "0")}::sui::SUI`, pool_key: "cetus:0x51e883ba7c0b566a26cbc8a94cd33eb0abd418a77cc1e60ad22fd9b1f29cd2ab",
    lifecycle: null, quote_decimals: "6", volume_24h: { usd: null, usd_complete: false }, window_24h: null,
  });
  const { trades, dollars, move } = flow({ stats, quote: "USDC" })["24h"]!;
  assert.deepEqual([trades, dollars?.net?.text, move], [{ buys: 0, sells: 0 }, "Net $0", 0]);
});

test("a launch nobody traded in a day has its zeros from its own answer, for no message comes", () => {
  const quiet = { checkpoint: 190, atMs: NOW - MINUTE };
  const all = flow({ quiet, waiting: true });
  for (const window of FLOW_WINDOWS) {
    const { move, trades, dollars, asOf } = all[window]!;
    assert.deepEqual([move, trades, dollars?.net?.text, asOf], [null, { buys: 0, sells: 0 }, "Net $0", clock(quiet.atMs)]);
  }
  assert.deepEqual(flow({ quiet, stats: message(LAUNCH) }), flow({ stats: message(LAUNCH) }), "the first trade's message is newer, and taken whole");
  assert.deepEqual(flow({ quiet: { ...quiet, checkpoint: 210 }, stats: message(LAUNCH) })["24h"]!.trades, { buys: 0, sells: 0 }, "and an answer newer than the last message leads it");
  assert.deepEqual(flow({ quiet: { ...quiet, atMs: NOW - 6 * MINUTE } })["5m"], { ...NOT_KNOWN, asOf: clock(NOW - 6 * MINUTE) });
});

/** Home's activity of a launch's day, as a server from before blast-infra#451 answers it on opening the page. */
const paid = (usd: string | null, usd_complete = usd !== null) => ({ quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1", usd, usd_complete });
const activityOf = (over: object = {}) => ({
  scope: "pool", window: "24h", from_ms: NOW - 24 * HOUR, to_ms: NOW - MINUTE, participants: 14, events: 33, buyers: 11, sellers: 6, backers: 0, claimers: 0,
  bought: [paid("127.29")], sold: [paid("210.66")], committed: [], latest_ms: NOW - HOUR, preview: [], ...over,
}) as unknown as NonNullable<Parameters<typeof flowOf>[0]["activity"]>;
const HOME_DAY = { "24h": { trades: null, asOf: clock(NOW - MINUTE), dollars: {
  boughtText: "$127.29", soldText: "$210.66", net: { bought: 127.29, sold: 210.66, text: "Net \u2212$83.37" }, buyers: null, sellers: null, pricedIn: null,
} } };

// Reviewed at 51ab8b09c: the page lost the day's dollars that blast.fun shows, until a trade brought the first message.
test("the day is of the later answer, and the shorter windows are the message's", () => {
  const activity = activityOf();
  for (const known of [{}, { waiting: true }, { stats: message(null) }]) assert.deepEqual(flow({ activity, ...known }), HOME_DAY);
  const besides = (sent: ReturnType<typeof message>) => ({ ...flow({ stats: sent }), "24h": { ...HOME_DAY["24h"], move: sent.windows["24h"].changeBps } });
  assert.deepEqual(flow({ activity, stats: message(LAUNCH) }), flow({ stats: message(LAUNCH) }), "a launch's message has the dollars");
  // On a graduated launch an older server counts the pool's trades, and has no dollars for them.
  const undollared = { ...LAUNCH, buy_quote: "0", sell_quote: "0" };
  assert.deepEqual(flow({ activity, stats: message(undollared, { lifecycle: "migrated" }) }), besides(message(undollared)));
  // Reviewed at 22b0ad39f: each of these took the figures Home has off the page.
  for (const [why, sent] of [
    ["one known side", { ...LAUNCH, buys: 1, sells: 0, buy_quote: "0", sell_quote: "0" }], ["a side without a price", { ...LISTED, sell_usd: null, unpriced: 1 }],
    ["no day among its windows", { "5m": LAUNCH, "24h": null }],
  ] as const) assert.deepEqual(flow({ activity, stats: message(sent) }), besides(message(sent)), why);
  const empty = { ...LAUNCH, buys: 0, sells: 0, buy_quote: "0", sell_quote: "0" };
  assert.deepEqual(flow({ activity, stats: message(empty, { timestamp_ms: NOW - HOUR }) }), besides(message(empty, { timestamp_ms: NOW - HOUR })), "an empty day from before the trades");
  assert.equal(flow({ activity, stats: message(empty) })["24h"]!.trades?.buys, 0, "a newer empty day stands");
  const short = activityOf({ sold: [paid("142.36"), paid(null)] });
  for (const sent of [{ ...LISTED, sell_usd: null, unpriced: 1 }, undollared]) assert.equal(flow({ activity: short, stats: message(sent) })["24h"]!.dollars!.soldText, "$142.36", "also where Home lacks a price too: the day stays of one count");
  assert.deepEqual(flow({ activity: activityOf({ to_ms: NOW }), stats: message(LAUNCH, { timestamp_ms: NOW - 25 * HOUR }) })["24h"]!.asOf, clock(NOW), "nor behind a message that is over");
  // Reviewed at 61fb0238f: $10 bought and $15 sold went back to an older message's $10 and $1, a net of +$9.
  const traded = activityOf({ latest_ms: NOW - HOUR + 1 });
  assert.deepEqual(flow({ activity: traded, stats: message(LISTED, { timestamp_ms: NOW - HOUR }) }), HOME_DAY, "a trade after the message");
  // Reviewed at c0a4848b6: a $20 buy left the day at 12:05 without a new trade, and the noon message's +$15 stood over Home's −$5.
  const noon = message({ ...LISTED, buy_usd: "30.004", sell_usd: "15.001" }, { timestamp_ms: NOW - 5 * MINUTE });
  const later = (bought: string, sold = "15.00", to_ms = NOW - MINUTE) => flow({ activity: activityOf({ bought: [paid(bought)], sold: [paid(sold)], to_ms }), stats: noon });
  const rolled = later("10.00");
  assert.deepEqual([rolled["24h"]!.dollars!.net!.text, rolled["24h"]!.asOf], ["Net \u2212$5", clock(NOW - MINUTE)]);
  assert.deepEqual({ ...rolled, "24h": undefined }, { ...flow({ stats: noon }), "24h": undefined }, "the other windows stay, with their own time");
  assert.deepEqual(later("10.00", "15.00", NOW - 6 * MINUTE), flow({ stats: noon }), "an earlier read of Home");
  assert.deepEqual(flow({ activity: traded, quiet: { checkpoint: 1, atMs: NOW - HOUR } }), HOME_DAY, "traded after the launch's own empty day");
  assert.equal(flow({ activity, quiet: { checkpoint: 1, atMs: NOW } })["24h"]!.trades?.buys, 0);
});

// Reviewed at bb56e7329: the last trade left the day, and the older message's net stood over Home's newer answer that there was none.
test("a newer answer of Home that nobody traded the day ends an older message's net", () => {
  const none = activityOf({ bought: [], sold: [], latest_ms: null });
  const stats = message(LISTED, { timestamp_ms: NOW - 5 * MINUTE });
  const swaps = { ...DAY, count: 0, sides: { buys: 0, sells: 0 }, to_ms: NOW - 2 * MINUTE };
  const day = (known: Parameters<typeof flow>[0]) => { const { asOf, dollars, trades } = flow({ activity: none, ...known })["24h"]!; return [asOf, dollars?.net?.text, trades]; };
  const stood = [clock(NOW - 5 * MINUTE), "Net +$99", { buys: 9, sells: 2 }];
  const empty = (at: number) => [clock(at), "Net $0", { buys: 0, sells: 0 }];
  assert.deepEqual(day({ stats, onCurve: true }), empty(NOW - MINUTE));
  assert.deepEqual(day({ stats, swaps }), empty(swaps.to_ms), "a graduated launch, as of the older of Home's two counts");
  assert.deepEqual(day({ stats, day: swaps }), empty(swaps.to_ms), "a listed coin");
  // Home's activity can lack a DEX's trades, so alone it proves nothing off the curve.
  for (const known of [{}, { swaps: { ...swaps, count: null } }, { swaps: DAY }, { swaps: { ...swaps, to_ms: NOW - 6 * MINUTE } }]) assert.deepEqual(day({ stats, ...known }), stood);
  assert.deepEqual(day({ stats, onCurve: true, activity: activityOf({ bought: [], sold: [], to_ms: NOW - 6 * MINUTE }) }), stood, "an earlier read of Home");
  assert.equal(day({ stats, onCurve: true, activity: activityOf({ bought: [paid(null)], sold: [] }) })[1], "Net +$99", "a trade without a price is a trade");
  assert.deepEqual(flow({ activity: none, day: swaps }), { "24h": { trades: { buys: 0, sells: 0 }, asOf: clock(swaps.to_ms) } }, "a listed coin without a message has its day alone");
});

test("Home's day has a net only with a price on every trade, and is not used without a dollar", () => {
  // Reviewed at 22b0ad39f: $10 bought, some of it without a price, and $15 sold said "Net −$5".
  for (const [over, texts] of [
    [{ bought: [paid("10.00", false)], sold: [paid("15.00")] }, ["$10", "$15"]], [{ sold: [paid("142.36"), paid(null)] }, ["$127.29", "$142.36"]], [{ sold: [paid(null)] }, ["$127.29", null]],
    // An amount without dollars is not priced, whatever it says of itself.
    [{ sold: [paid("142.36"), paid(null, true)] }, ["$127.29", "$142.36"]],
  ] as const) {
    const { dollars } = flow({ activity: activityOf(over) })["24h"]!;
    assert.deepEqual([dollars!.net, dollars!.boughtText, dollars!.soldText], [null, ...texts]);
  }
  // Reviewed at 61fb0238f: two coins paid with, $1.0149 each, against $1.0051 and $1.0151, which Home sends in cents: "Net −$0.01" was +$0.01.
  const net = (bought: string[], sold: string[]) => flow({ activity: activityOf({ bought: bought.map((usd) => paid(usd)), sold: sold.map((usd) => paid(usd)) }) })["24h"]!.dollars!.net!;
  assert.deepEqual(net(["1.01", "1.01"], ["1.01", "1.02"]), { bought: 2.02, sold: 2.0300000000000002, text: "" }, "both sides, and no sign that rounding could turn");
  assert.equal(net(["1.01", "1.01"], ["1.02", "1.02"]).text, "Net \u2212$0.02");
  assert.equal(net(["1.01"], ["1.02"]).text, "Net \u2212$0.01");
  const tiny = flow({ activity: activityOf({ sold: [paid("0.00")] }) })["24h"]!.dollars!;
  assert.equal(tiny.soldText, "<$0.01", "under half a cent is not nothing");
  const none = { bought: [], sold: [] };
  for (const over of [{ bought: [paid(null)], sold: [paid(null)] }, none, { scope: "followed" }, { window: "1h" }, { to_ms: NOW - 25 * HOUR }]) {
    assert.deepEqual(flow({ activity: activityOf(over) }), every(NOT_KNOWN), JSON.stringify(over));
  }
  assert.equal(flow({ activity: activityOf({ sold: [] }) })["24h"]!.dollars!.soldText, "$0");
});
