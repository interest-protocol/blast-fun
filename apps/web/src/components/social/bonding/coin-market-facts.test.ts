import assert from "node:assert/strict";
import test from "node:test";

import { TOP10_NOTE, TOP10_SERVICES_NOTE, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinMarketFacts, framePressure, homePressure, NOTHING_LANDED, PRESSURE_SERVES_MS, pressureSince, rowFacts, tapePressure, type Landed, type PressureWindow } from "./coin-market-facts.ts";

const facts = (topExcludesServices?: boolean) =>
  coinMarketFacts({ liquidity: "$11K", volume: "$4K", buyers: 3, holders: 7, top: 1_234, topExcludesServices, fdv: "$22K" });

test("the facts row's Top 10 states the service-wallet rule only when the read sends it", () => {
  const plain = facts().find((fact) => fact.label === "Top 10");
  assert.deepEqual(plain, { label: "Top 10", value: "12%" }, "no flag: today's label, its usual explanation from Fact");
  assert.equal(facts(false).some((fact) => fact.label === TOP10_SERVICES_WORD), false);
  const ruled = facts(true).find((fact) => fact.label === TOP10_SERVICES_WORD);
  assert.deepEqual(ruled, { label: "Top 10 excl. services", value: "12%", note: TOP10_SERVICES_NOTE });
  assert.notEqual(TOP10_SERVICES_NOTE, TOP10_NOTE);
});

/** On 2026-12-25 a phone's page came with four figures and got the other two when it woke, and Holders and Buyers changed places. */
test("the row has every figure from the server's first frame, in one order, and marks the two a desktop header shows", () => {
  const marked = (row: Parameters<typeof rowFacts>[0], inHeader: boolean) => rowFacts(row, inHeader).map((fact) => fact.label + (fact.inHeader ? " *" : ""));
  const labels = ["Liquidity", "24h volume", "Holders", "Buyers", "Top 10", "FDV"];
  assert.deepEqual(marked(facts(), false), labels, "a phone's first three are Liquidity, volume and holders");
  assert.deepEqual(marked(facts(), true), ["Liquidity", "24h volume *", "Holders *", "Buyers", "Top 10", "FDV"]);
  // A figure still on its way has its cell; one nobody counts has none, at any width.
  const cell = (label: string, value: string | null | undefined) => ({ label, value });
  for (const inHeader of [true, false]) {
    assert.equal(rowFacts([cell("24h volume", "$4K"), cell("Holders", undefined), cell("FDV", "$22K")], inHeader).length, 3);
    assert.equal(rowFacts([cell("24h volume", "$4K"), cell("Holders", null), cell("FDV", "$22K")], inHeader).length, 2);
  }
});

const usd = (value: string | null) => [{ quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1", usd: value, usd_complete: value !== null }] satisfies PressureWindow["bought"];
const activity = (to_ms: number, bought: string | null, sold: string | null): PressureWindow => ({ bought: usd(bought), sold: usd(sold), buyers: 2, sellers: 1, window: "24h", to_ms });
const landed = (newestMs: number, buy: Partial<Landed["buy"]> = {}, sell: Partial<Landed["buy"]> = {}): Landed =>
  ({ buy: { ...NOTHING_LANDED.buy, ...buy }, sell: { ...NOTHING_LANDED.sell, ...sell }, newestMs });
const home = (bought: string | null, sold: string | null, since = NOTHING_LANDED, now: number | null = null) => pressureSince(homePressure(activity(100, bought, sold)), since, now);

test("trades since Home's read are added to it, and only those surely not in it", () => {
  const now = home("200", "100", landed(120, { usd: 50, priced: 1, wallets: 1 }, { usd: 30, priced: 1, wallets: 3 }));
  assert.deepEqual(now && [now.bought, now.sold, now.buyers, now.sellers], [250, 130, null, null]);
  assert.equal(home("200", null), null, "a side without a price draws no split");
  const { missed } = homePressure(activity(100, "1", "1"))!;
  assert.deepEqual([99, 100, 101].map(timestampMs => missed({ checkpoint: 9, timestampMs })), [false, false, true]);
  assert.equal(homePressure(null), null);
  const read = activity(100, "10", "10");
  const some = pressureSince(homePressure({ ...read, sold: read.sold.map((row) => ({ ...row, usd_complete: false })) }), NOTHING_LANDED, null);
  assert.equal(some?.partial, true, "a sum that lacks trades says so");
});

test("Home counts same-time trades through the market checkpoint and sums tiny trades", () => {
  const base = homePressure({ ...activity(120, "1", "1"), latest_ms: 110 }, 50)!;
  assert.equal(base.missed({ timestampMs: 110, checkpoint: 51 }), true);
  assert.equal(base.missed({ timestampMs: 110, checkpoint: 50 }), false);
  assert.equal(base.missed({ timestampMs: 115, checkpoint: 50, usd: 0.001 }), false);
});

test("a read from long before the newest trade no longer stands", () => {
  assert.notEqual(home("1", "1", landed(100 + PRESSURE_SERVES_MS)), null);
  assert.equal(home("1", "1", landed(101 + PRESSURE_SERVES_MS)), null);
  assert.equal(home("1", "1", NOTHING_LANDED, 101 + PRESSURE_SERVES_MS), null, "nor with no trade since");
});

test("a coin's own frame says its pressure through its checkpoint, with no curve wallet counts after migration", () => {
  const day = { buyers: 4, sellers: 1, buys: 9, sells: 1, trades: 10, volumeUsd: "300", boughtUsd: "200", soldUsd: "100", changeBps: null };
  const stats = (window: object = {}, more: object = {}) => ({ checkpoint: 50, asOfMs: 1_000, lifecycle: "live", windows: { "24h": { ...day, ...window } }, ...more }) as unknown as LiveCoinStats;
  const shown = (...from: Parameters<typeof framePressure>) => pressureSince(framePressure(...from), NOTHING_LANDED, null);
  assert.deepEqual(shown(stats(), activity(900, "1", "1")), { bought: 200, sold: 100, buyers: 4, sellers: 1, unpriced: 0, window: "24h" });
  assert.equal(shown(stats({}, { lifecycle: "migrated" }), activity(900, "1", "1"))?.buyers, null);
  assert.equal(shown(stats({}, { lifecycle: "migrated" }), null)?.buyers, null);
  assert.equal(framePressure(stats({ soldUsd: null }), null), null, "it does not say");
  assert.equal(shown(stats({ buyers: null }), null)?.buyers, null);
  assert.equal(pressureSince(framePressure(stats({ soldUsd: "0" }), null), landed(1_001, {}, { unpriced: 1 }), null), null, "the only sell has no price: not 100% buying");
  assert.equal(pressureSince(framePressure(stats(), null), landed(1_001, {}, { unpriced: 1 }), null), null, "nor is it still what it was before one");
  assert.equal(shown(stats({ boughtUsd: "0", soldUsd: "0" }), null), null);
  assert.equal(framePressure(stats(), activity(1_001 + PRESSURE_SERVES_MS, "1", "1")), null, "a quiet coin's old frame gives way to the read");
  assert.equal(framePressure(null, null), null);
  assert.equal(framePressure(stats(), activity(31_001, "1", "1")), null, "what left the window since is gone from Home's read alone");
  const frame = framePressure(stats(), null)!;
  assert.deepEqual([frame.serves(1_000 + PRESSURE_SERVES_MS), frame.serves(1_001 + PRESSURE_SERVES_MS)], [true, false], "a page back after a long time");
  assert.deepEqual([50, 51].map(checkpoint => frame.missed({ checkpoint, timestampMs: 1 })), [false, true]);
});

test("SUI's pressure is its newest trades, and leaves out one without a price", () => {
  const swap = (side: "buy" | "sell", usd_value: string | null, sender: string) => ({ side, usd_value, sender, timestamp_ms: 100 });
  assert.deepEqual(tapePressure([swap("buy", "30", "0x1"), swap("buy", "20", "0x1"), swap("sell", "10", "0x2"), swap("sell", null, "0x3")], true, null),
    { bought: 50, sold: 10, buyers: 1, sellers: 2, unpriced: 1, window: "last 4 trades" });
  assert.equal(tapePressure([swap("buy", "30", "0x1"), swap("sell", null, "0x3")], true, null), null, "a side with no price at all is not nothing sold");
  assert.equal(tapePressure([], true, null), null);
  const known = [swap("buy", "30", "0x1")];
  const later = 101 + PRESSURE_SERVES_MS;
  assert.notEqual(tapePressure(known, true, later), null, "a quiet stream still says the last trades");
  assert.equal(tapePressure(known, false, later), null, "one long away does not");
  assert.notEqual(tapePressure(known, false, later - 1), null);
});
