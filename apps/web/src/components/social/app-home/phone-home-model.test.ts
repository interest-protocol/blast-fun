import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { filterLabel, payAtoms, phoneWallet, rowBuy, tickerBuy, trendingRows, trendingSort } from "./phone-home-model.ts";

const NOW = 1_800_000_000_000;
const QUICK = { amount: "2", pay: "sui", slippageBps: 100 } as const;

function coin(over: Partial<Record<string, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, icon_url: null,
    lifecycle: "live", tradable: true, curve: { lifecycle: "live" }, sale: null,
    quote: { symbol: "SUI", type: "0x2::sui::SUI" }, price_usd: "0.00002",
    ...over,
  } as unknown as AppHomeCoin;
}

test("wallet pill: the total and today's move in the board's words; hidden stays hidden; unknown says Wallet", () => {
  const ready = (total: number | null, today: number | null) =>
    ({ status: "ready", summary: { total_usd: total, today: today === null ? null : { usd: today, pct: 1 } } }) as const;
  assert.deepEqual(phoneWallet(ready(14_251.4, 312.4), false), { value: "$14,251", today: { text: "+$312", dir: "up" } });
  assert.deepEqual(phoneWallet(ready(3.42, -1.5), false), { value: "$3.42", today: { text: "−$1.50", dir: "down" } });
  assert.deepEqual(phoneWallet(ready(50, 0.001), false).today, { text: "$0", dir: "flat" });
  assert.deepEqual(phoneWallet(ready(50, null), false).today, null, "today shows only once known");
  assert.deepEqual(phoneWallet({ status: "loading" }, false), { value: "Wallet", today: null });
  assert.notEqual(phoneWallet(ready(14_251, 96), true).value, "$14,251", "hidden amounts stay hidden");
  assert.equal(phoneWallet(ready(14_251, 96), true).today, null);
});

test("ticker: the latest real buy with the buyer's short address; none without a buy", () => {
  assert.equal(tickerBuy(null), null);
  const pill = tickerBuy({ id: "t1", coin: coin(), actor: "0x1234567890abcdef1234567890abcdef", amount: 12, pay: "SUI", big: false });
  assert.equal(pill?.verb, "bought");
  assert.equal(pill?.coin.symbol, "CAT");
  assert.ok(pill?.who.name.startsWith("0x12") && pill.who.name.endsWith("cdef"), pill?.who.name);
});

test("pay atoms: decimals per pay coin; junk is null", () => {
  assert.equal(payAtoms("1.5", "sui"), 1_500_000_000n);
  assert.equal(payAtoms("5", "usdc"), 5_000_000n);
  assert.equal(payAtoms("0.1234567891", "sui"), 123_456_789n, "extra digits are cut");
  assert.equal(payAtoms("abc", "sui"), null);
});

test("row ⚡: off while trading is off; enough only fails on a known short balance", () => {
  assert.equal(rowBuy(coin(), QUICK, NOW, false, null), null);
  const unknown = rowBuy(coin(), QUICK, NOW, true, null);
  assert.equal(unknown?.route, "curve");
  assert.deepEqual(unknown?.pill, { amount: "2", coin: "SUI", enough: true });
  assert.equal(rowBuy(coin(), QUICK, NOW, true, { sui: "1000000000", usdc: "0" })?.pill.enough, false, "1 SUI held, 2 wanted");
  assert.equal(rowBuy(coin(), QUICK, NOW, true, { sui: "2000000000", usdc: "0" })?.pill.enough, true);
  assert.equal(rowBuy(coin({ quote: { symbol: "DEEP", type: "0xd::deep::DEEP" } }), QUICK, NOW, true, null), null, "a quote we cannot pay has no ⚡");
});

test("trending: Gainers sorts by the move; other sorts keep the read's order; unknown sort falls back", () => {
  const rows = [{ id: "a", c: 1 }, { id: "b", c: null }, { id: "c", c: 9 }];
  assert.deepEqual(trendingRows(rows, "gainers", (row) => row.c).map((row) => row.id), ["c", "a", "b"]);
  assert.equal(trendingRows(rows, "volume", (row) => row.c), rows);
  assert.equal(trendingSort("nope"), "trending");
  assert.equal(trendingSort("marketCap"), "marketCap");
});

test("filter button name says what is set", () => {
  assert.equal(filterLabel("launches", false, "new", "trending"), "New filters");
  assert.equal(filterLabel("launches", true, "graduated", "trending").endsWith(", set"), true);
  assert.equal(filterLabel("following", true, "new", "trending"), "Filters: verified teams only");
  assert.equal(filterLabel("trending", false, "new", "volume"), "Filters");
  assert.match(filterLabel("trending", true, "new", "volume"), /^Filters: sorted by \S/);
});
