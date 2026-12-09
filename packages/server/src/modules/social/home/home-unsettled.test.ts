import assert from "node:assert/strict";
import test from "node:test";

import { coinOf, settledPriceOf, type FactsRow } from "@blast/server/modules/social/home/coins.ts";

const NOW = 1_000_000;
const facts: FactsRow = {
  presale_id: null, coin_type: "0x1::fixture::TEST", symbol: "TEST", name: "Test", icon_url: null, verified_team: false,
  tracked_pool_only: false, sale_decimals: 9, lifecycle: "migrated", venue: "blast", pool_id: null,
  quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, start_ms: "0", end_ms: "0", raise_target: "0", raised: "0",
  participants: "0", opened_ms: null, launched_ms: "1", launch_id: null, supply: "1000000000000", total_supply: "1000000000000",
  price_usd: "2", price_as_of_ms: String(NOW - 1_000), price_checkpoint: "7", price_24h_usd: "1", open_24h_as_of_ms: "0", change_24h_from_ms: "0",
  holders: "5", holders_as_of_ms: null, holders_at_start: null, quote_price_usd: "3", escrowed: null,
  curve_lifecycle: "live", quote_reserve: "1", graduation_target: "10", graduated_ms: null,
};
const item = (row: FactsRow) => coinOf({
  facts: row, activity: { scope: "pool", window: "24h", from_ms: 0, to_ms: NOW, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] },
  score: 0, nowMs: NOW, supply: row.supply, totalSupply: row.total_supply, posts: 0, spark: [], top_holders: { holders: [], share_bps: null },
  mobileMarket: {
    presale_id: row.presale_id, coin_type: row.coin_type, open_usd: "1", escrowed: null,
    coin_reserve: null, quote_reserve: null, reserves_as_of_ms: null, quote_usd: null, quote_as_of_ms: null,
  },
  includeLiveInputs: true,
});

// Fails if a curve in its opening round or a presale not trading yet shows a price, cap or FDV, or a settled coin loses them.
test("an unsettled sale carries no price, FDV, cap, day change or live inputs; a trading coin keeps them", () => {
  const unsettled = { round: { ...facts, curve_lifecycle: "opening_round" }, presale: { ...facts, presale_id: "0xsale", lifecycle: "open", curve_lifecycle: null } };
  for (const [name, row] of Object.entries(unsettled)) {
    const coin = item(row);
    assert.equal(settledPriceOf(row, NOW), null, name);
    assert.deepEqual([coin.price_usd, coin.price_as_of_ms, coin.fdv_usd, coin.change_24h_bps, coin.mobile_market?.market_cap_usd], [null, null, null, null, null], name);
    assert.equal(coin.live_inputs, undefined, name);
  }
  for (const row of [facts, { ...facts, presale_id: "0xsale", curve_lifecycle: null }]) {
    const coin = item(row);
    assert.equal(coin.price_usd, "2");
    assert.notEqual(coin.fdv_usd, null);
    assert.notEqual(coin.mobile_market?.market_cap_usd, null);
    assert.ok(coin.live_inputs);
  }
});

test("Home coins carry the confirmed publication digest only when one is available", () => {
  const digest = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  assert.equal(item({ ...facts, post_quantum: digest }).post_quantum, digest);
  assert.equal(item({ ...facts, post_quantum: null }).post_quantum, undefined);
  assert.equal(item(facts).post_quantum, undefined);
});
