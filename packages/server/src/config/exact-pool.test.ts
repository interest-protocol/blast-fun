import assert from "node:assert/strict";
import test from "node:test";
import { CORE_COINS, INDEXED_POOL_COINS, indexedPoolCoin, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { exactPoolRegistration, previewMarkets } from "./exact-pool-registration.ts";
import { activeCetusPool } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";

const pair = {
  symbol: "SAMPLE", name: "Sample", logoUrl: "https://example.org/coin.png", decimals: 9,
  coinType: "0x" + "1".repeat(64) + "::sample::SAMPLE", trackingStartedAtMs: 1700000000000,
  poolKey: "cetus:0x" + "2".repeat(64), additionalTapePool: "cetus:0x" + "3".repeat(64),
};

test("a single exact pool is opt-in and retires when the catalog takes over", () => {
  assert.equal(exactPoolRegistration(undefined), undefined);
  assert.deepEqual(exactPoolRegistration(JSON.stringify(pair)), { ...pair, quote: SUI_POOL_QUOTE });
  assert.equal(exactPoolRegistration(JSON.stringify({ ...pair, coinType: INDEXED_POOL_COINS[0]!.coinType })), undefined);
});

test("reject malformed config, overlaps, untrusted metadata and quote overrides", () => {
  const overlap = INDEXED_POOL_COINS.find((c) => c.poolKey.startsWith("cetus:"))!.poolKey;
  for (const patch of [
    { coinType: "SAMPLE" }, { poolKey: "cetus:0x1" }, { poolKey: overlap }, { additionalTapePool: overlap },
    { additionalTapePool: pair.poolKey }, { decimals: 3.5 }, { trackingStartedAtMs: -1 }, { logoUrl: "http://example.org" },
    { quote: SUI_POOL_QUOTE }, { verifiedTeam: true },
  ]) assert.throws(() => exactPoolRegistration(JSON.stringify({ ...pair, ...patch })), /Invalid BLAST_EXACT_POOL_JSON/);
  assert.throws(() => exactPoolRegistration("bad input"), /Invalid BLAST_EXACT_POOL_JSON/);
});

test("a last price alone never qualifies an inactive primary pool", () => {
  assert.ok(activeCetusPool({ is_pause: false, liquidity: "233965829603806" }));
  for (const fields of [null, {}, { is_pause: true, liquidity: "1" }, { is_pause: false, liquidity: "0", current_sqrt_price: "1" }]) {
    assert.equal(activeCetusPool(fields), false);
  }
});

test("preview markets use only primary SUI pools and retire when cataloged", () => {
  const first = { coinType: pair.coinType, poolKey: pair.poolKey, decimals: 6 };
  const second = { coinType: "0x" + "4".repeat(64) + "::other::OTHER", poolKey: pair.additionalTapePool, decimals: 6 };
  const listed = INDEXED_POOL_COINS.find((coin) => coin.poolKey.startsWith("cetus:"))!;
  const markets = (rows: unknown[]) => previewMarkets(JSON.stringify(rows));
  assert.deepEqual(previewMarkets(undefined), []);
  assert.deepEqual(markets([first, second]), [first, second].map((row) => ({ ...row, quote: SUI_POOL_QUOTE, preview: true })));
  assert.deepEqual(markets([first, { ...second, coinType: listed.coinType, poolKey: listed.poolKey }]), markets([first]));
  for (const patch of [
    { coinType: first.coinType }, { poolKey: first.poolKey }, { poolKey: listed.poolKey },
    { decimals: 19 }, { quote: SUI_POOL_QUOTE }, { additionalTapePool: first.poolKey }, { poolKey: "cetus:0x1" },
  ]) assert.throws(() => markets([first, { ...second, ...patch }]), /Invalid BLAST_PREVIEW_MARKETS_JSON/);
  assert.deepEqual(markets([first, second, { ...first, coinType: listed.coinType, poolKey: listed.poolKey }]), markets([first, second]));
  const batch = Array.from({ length: 9 }, (_, i) => ({
    ...pair, coinType: "0x" + String(i + 1).repeat(64) + "::token::TOKEN",
    poolKey: "cetus:0x" + String(i + 1).repeat(64), additionalTapePool: undefined,
  }));
  assert.equal(markets(batch.slice(0, 8)).length, 8);
  assert.throws(() => markets(batch), /Invalid BLAST_PREVIEW_MARKETS_JSON/);
  assert.throws(() => previewMarkets("bad input"), /Invalid BLAST_PREVIEW_MARKETS_JSON/);
});

test("a catalog coin takes a market from the settings until the catalog tracks one", () => {
  const untracked = CORE_COINS.find((coin) => !indexedPoolCoin(coin.coinType))!;
  const row = { ...pair, coinType: untracked.coinType, symbol: untracked.symbol, decimals: untracked.decimals };
  assert.deepEqual(previewMarkets(JSON.stringify([row])), [{ ...row, quote: SUI_POOL_QUOTE, preview: true }]);
  assert.throws(() => previewMarkets(JSON.stringify([{ ...row, decimals: row.decimals + 1 }])), /Invalid BLAST_PREVIEW_MARKETS_JSON/);
  // SUI's own market is quoted in USDC, outside the SUI pool list.
  assert.deepEqual(previewMarkets(JSON.stringify([{ ...row, coinType: SUI_COIN_TYPE }])), []);
});

test("one preview registration supplies the primary market and exact history, without pool aliases", () => {
  const other = { ...pair, coinType: "0x" + "4".repeat(64) + "::other::OTHER",
    poolKey: "cetus:0x" + "5".repeat(64), additionalTapePool: "cetus:0x" + "6".repeat(64) };
  const previews = (...rows: unknown[]) => previewMarkets(JSON.stringify(rows));
  assert.deepEqual(previews(pair, other), [pair, other].map(row => ({ ...row, quote: SUI_POOL_QUOTE, preview: true })));
  for (const patch of [
    { additionalTapePool: pair.poolKey }, { poolKey: pair.additionalTapePool }, { additionalTapePool: pair.additionalTapePool },
    { additionalTapePool: other.poolKey }, { additionalTapePool: INDEXED_POOL_COINS[0]!.poolKey },
    { trackingStartedAtMs: 0 }, { verifiedTeam: true }, { name: undefined },
  ]) assert.throws(() => previews(pair, { ...other, ...patch }), /Invalid BLAST_PREVIEW_MARKETS_JSON/);
});

test("previews cannot shadow the separate exact pair or either of its pools", () => {
  const exact = exactPoolRegistration(JSON.stringify(pair));
  for (const patch of [{ coinType: pair.coinType }, { poolKey: pair.poolKey }, { poolKey: pair.additionalTapePool }]) {
    const row = { coinType: "0x" + "4".repeat(64) + "::other::OTHER", poolKey: "cetus:0x" + "5".repeat(64), decimals: 6, ...patch };
    assert.throws(() => previewMarkets(JSON.stringify([row]), exact), /Invalid BLAST_PREVIEW_MARKETS_JSON/);
  }
});
