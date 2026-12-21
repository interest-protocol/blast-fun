import assert from "node:assert/strict";
import test from "node:test";
import { INDEXED_POOL_COINS, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { marketPools } from "./exact-pool.ts";
import { exactPoolRegistration } from "./exact-pool-registration.ts";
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

test("POP and QCAT market data use each primary SUI pool exactly once", () => {
  const expected = [
    ["0xf37a4ca45f2e1f14352c24485aa774888ccb6ac969cde3ef3443ba7d9e957bba::pop::POP", "cetus:0xc2dcaf39fd9e34a6f5ec0df8db731b8050282a5622764b11edd7c17e215ee5df"],
    ["0x55b19f3453bfc7f92d3721f80d3cade2679b45a429d964ea7fd87a7d550355f8::qcat::QCAT", "cetus:0x0c178b8e4ded48117cf910f68ed69d9615d2587389cbb069d17bb2cd9adb10d4"],
  ] as const;
  for (const [type, key] of expected) {
    const matches = marketPools.filter((coin) => coin.coinType === type);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.poolKey, key);
    assert.equal(matches[0]?.decimals, 6);
    assert.deepEqual(matches[0]?.quote, SUI_POOL_QUOTE);
  }
});
