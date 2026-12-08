import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { INDEXED_POOL_COINS, indexedPoolCoin, isStandalonePool } from "./core-coins.ts";

test("SUI's page prices in USDC across its two allowlisted pools; community pools stay SUI-paired", () => {
  const sui = indexedPoolCoin("0x2::sui::SUI");
  assert.equal(sui?.quote.coinType, USDC_COIN_TYPE);
  assert.equal(sui?.quote.decimals, 6);
  assert.equal(sui?.major, true);
  assert.deepEqual(sui?.poolKeys.map((key) => key.split(":")[0]), ["cetus", "bluefin"]);
  assert.equal(sui?.poolKey, sui?.poolKeys[0]);
  for (const key of sui?.poolKeys ?? []) assert.ok(isStandalonePool(key));

  const one = INDEXED_POOL_COINS.find((coin) => coin.symbol === "ONE")!;
  const page = indexedPoolCoin(one.coinType);
  assert.equal(page?.quote.coinType, SUI_COIN_TYPE);
  assert.deepEqual(page?.poolKeys, [one.poolKey]);
  assert.ok(isStandalonePool(one.poolKey));

  assert.equal(INDEXED_POOL_COINS.some((coin) => coin.coinType === SUI_COIN_TYPE), false, "Home's pool list keeps SUI out");
  assert.equal(indexedPoolCoin(USDC_COIN_TYPE), undefined);
});

test("WAL reads both SUI-paired tapes but uses its canonical pool for price and chart", () => {
  const wal = INDEXED_POOL_COINS.find((coin) => coin.symbol === "WAL")!;
  const page = indexedPoolCoin(wal.coinType);
  const second = "cetus:0xf4238fa592c9ed7f148fd091cb2c4147cb15ad81b797115ce42971923ebf6e4c";
  assert.equal(page?.quote.coinType, SUI_COIN_TYPE);
  assert.equal(page?.major, false);
  const canonical = "cetus:0x72f5c6eef73d77de271886219a2543e7c29a33de19a6c69c5cf1899f729c3f17";
  assert.equal(page?.poolKey, canonical);
  assert.deepEqual(page?.poolKeys, [canonical, second]);
  assert.ok(isStandalonePool(second));
});

test("Hashi BTC opens its tracked Bluefin coin page with a USDC quote", () => {
  const hashi = INDEXED_POOL_COINS.find((coin) => coin.symbol === "hashiBTC");
  assert.ok(hashi);
  const page = indexedPoolCoin(hashi.coinType);
  assert.deepEqual(page?.quote, { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 });
  assert.equal(page?.decimals, 8);
  assert.equal(page?.major, false);
  assert.deepEqual(page?.poolKeys, [hashi.poolKey]);
  assert.ok(hashi.poolKey.startsWith("bluefin:"));
  assert.ok(isStandalonePool(hashi.poolKey));
});
