import assert from "node:assert/strict";
import test from "node:test";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { communityMarks, INDEXED_POOL_COINS, indexedPoolCoin, isStandalonePool } from "./core-coins.ts";

test("Hashi BTC opens its USDC-quoted Bluefin market outside the SUI pool list", () => {
  const type = "0xd30fb3f8914efdbeb7b8e85fae1d65dc584b44a1281f66737b92bb9f03a59d06::btc::BTC";
  const page = indexedPoolCoin(type);
  assert.ok(page);
  assert.equal(page.decimals, 8);
  assert.equal(page.quote.coinType, USDC_COIN_TYPE);
  assert.equal(page.quote.decimals, 6);
  assert.equal(page.poolKey, "bluefin:0x268a83d767880fb3dee32da288437f063e0d51f486f546bc3aeb28c046873049");
  assert.ok(isStandalonePool(page.poolKey));
  assert.equal(page.major, true);
});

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

test("a coin with a relevant second pool reads both SUI-paired tapes but charts its biggest pool", () => {
  for (const [symbol, chart, second] of [
    ["WAL", "cetus:0x72f5c6eef73d77de271886219a2543e7c29a33de19a6c69c5cf1899f729c3f17", "bluefin:0xe60bc7ade245b9f35b49686dfab0a18e5ca9176d49bef1b90f60d67d06315ff0"],
    ["DEEP", "cetus:0xe01243f37f712ef87e556afb9b1d03d0fae13f96d324ec912daffc339dfdcbd2", "cetus:0xd978d331772a5b90d5a4781e1232d18afd12019d0c35db79e3674beeda8f9126"],
    ["POP", "cetus:0xc2dcaf39fd9e34a6f5ec0df8db731b8050282a5622764b11edd7c17e215ee5df", "cetus:0x69e18a8227bcb5638d6afd6f76349d2ae8ac21b48214f0f1d95c9d3ac01aad72"],
    ["QCAT", "cetus:0x0c178b8e4ded48117cf910f68ed69d9615d2587389cbb069d17bb2cd9adb10d4", "cetus:0x3a62d1492045f0ff81859463831a48c081bc97a82221eb324971a6c90b037b3d"],
    ["FAITH", "cetus:0xc4c09f20f63d6dc10bf5c2163381b122c5368c54233820fd5fd3929fa9dac977", "cetus:0x85795f84c4ae0778760a97c3f8fd967ceabbf45833aa7ae9dafd92c78e4f8817"],
    ["MANIFEST", "bluefin:0x15a1adef56e1b716c29a6ce7df539fd7b8080da283199c92c6caa6f641a61c3f", "cetus:0x91b262b36f9626f741ad1c2980779aafde29bc85afdc48e56c47292ff21ef7d6"],
  ] as const) {
    const coin = INDEXED_POOL_COINS.find((entry) => entry.symbol === symbol)!;
    const page = indexedPoolCoin(coin.coinType);
    assert.equal(page?.quote.coinType, SUI_COIN_TYPE, symbol);
    assert.equal(page?.major, false, symbol);
    assert.equal(page?.poolKey, chart, symbol);
    assert.deepEqual(page?.poolKeys, [chart, second], symbol);
    assert.ok(isStandalonePool(second), symbol);
  }
});

test("FAITH tracks from its own registration checkpoint without a Blast deployer", () => {
  const coin = INDEXED_POOL_COINS.find((entry) => entry.coinType === "0x965c6cb391f2e240cea5f43a10de3495004c78c057d4c233159205c40c7e03e3::faith::FAITH")!;
  assert.equal(coin.trackingStartedAtMs, Date.parse("2026-12-15T05:04:06.958Z"));
  assert.equal(coin.category, "Sui ecosystem");
  assert.equal(coin.verifiedCommunity, true);
  assert.equal("verifiedTeam" in coin, false);
});

test("HIPPO tracks its one deep SUI pool from its listing, as a verified community", () => {
  const coin = indexedPoolCoin("0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG");
  assert.ok(coin && "indexFromCheckpoint" in coin);
  assert.equal(coin.symbol, "HIPPO");
  assert.equal(coin.quote.coinType, SUI_COIN_TYPE);
  assert.deepEqual(coin.poolKeys, ["cetus:0xb785e6eed355c1f8367c06d2b0cb9303ab167f8359a129bb003891ee54c6fce0"]);
  assert.ok(isStandalonePool(coin.poolKey));
  assert.equal(coin.indexFromCheckpoint, 358_830_000);
  assert.equal(coin.trackingStartedAtMs, 1_797_965_982_837);
  assert.equal(communityMarks(coin.coinType)?.verifiedCommunity, true);
  assert.equal("verifiedTeam" in coin || "raiseIn" in coin, false);
});

test("POP and QCAT are external communities and only QCAT has a publication proof", () => {
  for (const [type, symbol] of [
    ["0xf37a4ca45f2e1f14352c24485aa774888ccb6ac969cde3ef3443ba7d9e957bba::pop::POP", "POP"],
    ["0x55b19f3453bfc7f92d3721f80d3cade2679b45a429d964ea7fd87a7d550355f8::qcat::QCAT", "QCAT"],
  ] as const) {
    const coin = indexedPoolCoin(type);
    assert.ok(coin && "trackingStartedAtMs" in coin);
    assert.equal(coin.symbol, symbol);
    assert.equal(coin.category, "Sui ecosystem");
    assert.equal(coin.decimals, 6);
    assert.equal(coin.trackingStartedAtMs, symbol === "POP" ? 1_789_976_654_287 : 1_797_133_665_554);
    assert.equal("verifiedTeam" in coin || "raiseIn" in coin, false);
    assert.equal(communityMarks(type)?.verifiedCommunity, true);
    assert.equal(communityMarks(type)?.postQuantum, symbol === "QCAT" ? "ByN9BCxtGcUCd1Gn9a6rVYTN6nzCheUrksNyydQu1gKq" : undefined);
    assert.equal(communityMarks(type.replace(/^0x[^:]+/, "0x1")), undefined);
  }
});

test("HIPPO's community check belongs to the original coin, not to a copy", () => {
  const type = "0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG";
  assert.deepEqual(communityMarks(type), { verifiedCommunity: true });
  assert.equal(communityMarks(type.replace(/^0x[^:]+/, "0x1")), undefined);
});
