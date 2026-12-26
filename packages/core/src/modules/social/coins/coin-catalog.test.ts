import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import {
  CoinCatalogInvalid,
  CoinCatalogUnavailable,
  blastV1Coin,
  buildCoinCatalog,
  clearCoinCatalog,
  coinCatalog,
  coinMarks,
  coinNameMatches,
  coinPriority,
  coreCoin,
  countsHolders,
  curatedIdentity,
  ecosystemListCoins,
  fromCatalog,
  hasOddCharacter,
  indexedPoolCoin,
  installCoinCatalog,
  labelCutoffs,
  isStandalonePool,
  listedTwin,
  listedCoins,
  listedMeme,
  trackedPoolCoins,
  withoutWrongCoins,
  type ListedCoinRow,
} from "./coin-catalog.ts";

const key = (venue: string, tail: string) => `${venue}:0x${tail.padStart(64, "0")}`;
const symbols = (coins: readonly { symbol: string }[]) => coins.map((coin) => coin.symbol);
const pool = (tail: string, quote_type: string, role: "chart" | "tape") => ({ key: key("cetus", tail), quote_type, role });
/** The fixture with one row changed. */
const withRow = (symbol: string, change: Partial<Record<keyof ListedCoinRow, unknown>>) =>
  LISTED_COIN_ROWS.map((row) => (row.symbol === symbol ? { ...row, ...change } : row));

beforeEach(() => { installCoinCatalog(LISTED_COIN_ROWS); });
afterEach(clearCoinCatalog);

test("a process that has read no list refuses to answer, and never says a coin is unknown", () => {
  clearCoinCatalog();
  assert.throws(() => coreCoin(SUI_COIN_TYPE), CoinCatalogUnavailable);
  assert.throws(() => isStandalonePool(key("cetus", "a3")), CoinCatalogUnavailable);
});

test("a coin is found by its exact type, also when the address is written short", () => {
  assert.equal(coreCoin(listedType("BROOK"))?.decimals, 6);
  assert.equal(coreCoin("0x2::sui::SUI")?.symbol, "SUI");
  assert.equal(coreCoin(listedType("BROOK").replace("::BROOK", "::Brook")), undefined);
  assert.equal(coreCoin("0xb9::brook::BROOK"), undefined);
  assert.equal(coreCoin("not a type"), undefined);
});

test("a test coin can be raised in and is never a listed coin", () => {
  assert.equal(coreCoin(listedType("TEST_SUI")), undefined);
  assert.deepEqual(coinCatalog().raise.map((coin) => [coin.raiseOrder, coin.symbol]), [
    [0, "SUI"], [1, "USDC"], [2, "BUCK"], [4, "BROOK"], [5, "vaultBTC"], [6, "TEST_SUI"], [7, "LEAF"], [8, "CENT"], [9, "OLDIE"], [10, "SOLO"],
  ]);
});

test("a pool page names its chart pool first, every pool, and the coin it is priced in", () => {
  const brook = indexedPoolCoin(listedType("BROOK"));
  assert.equal(brook?.poolKey, key("cetus", "a3"));
  assert.deepEqual(brook?.poolKeys, [key("cetus", "a3"), key("cetus", "a4")]);
  assert.deepEqual(brook?.quote, { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 });
  assert.equal(brook?.major, false);

  const sui = indexedPoolCoin(SUI_COIN_TYPE);
  assert.deepEqual(sui?.quote, { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 });
  assert.equal(sui?.major, true);
  assert.equal(indexedPoolCoin(listedType("HARBOR")), undefined);
});

test("every coin with a tracked pool has its own Home row, except SUI", () => {
  assert.deepEqual(symbols(trackedPoolCoins()), ["BROOK", "vaultBTC", "BELL", "MEOW", "LEAF", "CENT", "OLDIE", "Visor", "SOLO"]);
  assert.deepEqual(symbols(ecosystemListCoins()), ["SUI", "USDC", "BUCK", "HARBOR", "suiTETHER"]);
  assert.equal(indexedPoolCoin(listedType("vaultBTC"))?.quote.symbol, "USDC");
  assert.equal(coreCoin(SUI_COIN_TYPE)?.poolKey, undefined);
});

test("every listed pool, tapes included, is a pool with no launch behind it", () => {
  assert.equal(isStandalonePool(key("cetus", "a4")), true);
  assert.equal(isStandalonePool(key("bluefin", "a2")), true);
  assert.equal(isStandalonePool(key("cetus", "ff")), false);
});

test("a wallet's three coins come first, then other listed coins, then the rest", () => {
  assert.deepEqual([SUI_COIN_TYPE, USDC_COIN_TYPE, listedType("BUCK"), listedType("HARBOR"), "0x99::x::X"].map(coinPriority), [0, 1, 2, 3, 4]);
});

test("the list decides coin by coin who wears a check, and a coin launched with a listed ticker wears none", () => {
  const launchedSui = `0x${"5a".repeat(32)}::sui::SUI`;
  assert.deepEqual(coinMarks(SUI_COIN_TYPE), { verified: false }, "listed is not yet verified");
  installCoinCatalog(withRow("SUI", { verified_team: true }));
  assert.deepEqual(coinMarks(SUI_COIN_TYPE), { verified: true });
  assert.deepEqual(coinMarks(USDC_COIN_TYPE), { verified: false }, "its neighbour's mark is not its own");
  assert.deepEqual(coinMarks(launchedSui), { verified: false });
  assert.deepEqual(coinMarks(launchedSui, true), { verified: true }, "the admin website can still verify a launched coin");
  assert.deepEqual(coinMarks(listedType("BELL")), { verified: false, verifiedCommunity: true });
  assert.deepEqual(coinMarks(listedType("MEOW")), { verified: false, verifiedCommunity: true, postQuantum: "MeowProof11111111111111111111111111111111111" });
});

test("holders are counted for a coin with a pool of its own, unless the list says they are not", () => {
  assert.deepEqual(["BELL", "OLDIE", "BROOK", "HARBOR"].map((symbol) => countsHolders(listedType(symbol))), [true, true, false, false]);
  assert.equal(countsHolders(SUI_COIN_TYPE), false);
  assert.equal(countsHolders(`0x${"5a".repeat(32)}::bell::BELL`), false);
});

test("the list says what a whale is, and a number we cannot read never costs the list", () => {
  const cutoffs = { whale_curve_trade_usd: "500", whale_pool_trade_usd: "1000" };
  const rows = (label_cutoffs: unknown) => LISTED_COIN_ROWS.map((row) => ({ ...row, label_cutoffs }));
  assert.equal(labelCutoffs(), undefined, "a list from before the field");
  installCoinCatalog(rows(cutoffs));
  assert.deepEqual(labelCutoffs(), cutoffs);
  // The row of the indexer's own test (blast-infra, `src/coin_list.rs`): sizes in text, and a rank that no screen reads.
  installCoinCatalog(rows({ whale_curve_trade_usd: "1.5", whale_pool_trade_usd: "3", top_trader_rank_cutoff: 1 }));
  assert.deepEqual(labelCutoffs(), { whale_curve_trade_usd: "1.5", whale_pool_trade_usd: "3" });
  for (const unread of [null, { ...cutoffs, whale_pool_trade_usd: "a lot" }]) {
    installCoinCatalog(rows(unread));
    assert.equal(labelCutoffs(), undefined);
    assert.equal(coreCoin(SUI_COIN_TYPE)?.symbol, "SUI");
  }
  clearCoinCatalog();
  assert.equal(labelCutoffs(), undefined, "a page with no list yet still draws its hints");
});

test("names and marks belong to the exact coin", () => {
  assert.equal(coinNameMatches(listedType("SOLO"), "Just One Coin", "justonecoin"), true);
  assert.equal(coinNameMatches(listedType("LEAF"), "Leaf", "justonecoin"), false);
  assert.deepEqual(curatedIdentity(listedType("vaultBTC"), "vBTC", "BTC"), { symbol: "vaultBTC", name: "Vault BTC" });
  assert.deepEqual(curatedIdentity(listedType("LEAF"), "LEAF", "Leaf on chain"), { symbol: "LEAF", name: "Leaf on chain" });
  assert.deepEqual(curatedIdentity(listedType("OLDIE"), "OLDIE", "old name"), { symbol: "OLDIE", name: "Oldie" });
  assert.equal(blastV1Coin(listedType("OLDIE"))?.dev, `0x${"f1".padStart(64, "0")}`);
  assert.equal(blastV1Coin(listedType("LEAF")), undefined);
  assert.deepEqual(symbols(listedCoins().filter((coin) => listedMeme(coin.coinType))), ["BELL", "MEOW", "LEAF", "CENT", "OLDIE", "Visor", "SOLO"]);
  assert.equal(listedMeme(`0x${"5a".repeat(32)}::leaf::LEAF`), undefined, "a copy of the ticker is no listed coin");
});

for (const [reason, why, rows] of [
  ["an empty list", /too_small/, []],
  ["a coin that is there twice", /coin_type is there twice/, [...LISTED_COIN_ROWS, { ...LISTED_COIN_ROWS[3]!, position: 99, raise_order: null, pools: [] }]],
  ["two coins under one raise number", /raise_order is there twice/, withRow("LEAF", { raise_order: 8 })],
  ["a raise number a Home lane cannot carry", /raise_order too_big/, withRow("LEAF", { raise_order: 256 })],
  ["two raise coins under one ticker", /two raise coins are called USDC/, withRow("LEAF", { symbol: "usdc" })],
  ["two coins in one wallet place", /wallet_order is there twice/, withRow("LEAF", { wallet_order: 0 })],
  ["SUI with the metadata id of USDC", /metadata_id is there twice/, withRow("SUI", { metadata_id: LISTED_COIN_ROWS[1]!.metadata_id })],
  ["two coins in one place", /position is there twice/, withRow("LEAF", { position: 0 })],
  ["a raise coin whose atoms are bigger than a cent", /cannot be raised in with 1 decimals/, withRow("CENT", { decimals: 1 })],
  ["a raise coin too fine for a 64-bit amount", /cannot be raised in with 10 decimals/, withRow("CENT", { decimals: 10 })],
  ["a pool of two coins", /shares a pool/, withRow("LEAF", { pools: LISTED_COIN_ROWS[3]!.pools })],
  ["pools without a chart", /one chart pool/, withRow("LEAF", { pools: [pool("a9", SUI_COIN_TYPE, "tape")] })],
  ["two chart pools", /one chart pool/, withRow("LEAF", { pools: [pool("a8", SUI_COIN_TYPE, "chart"), pool("a9", SUI_COIN_TYPE, "chart")] })],
  ["pools in two pay coins", /one quote for all/, withRow("BROOK", { pools: [pool("a3", SUI_COIN_TYPE, "chart"), pool("a4", USDC_COIN_TYPE, "tape")] })],
  ["a pool in a coin the list does not have", /unlisted coin/, withRow("LEAF", { pools: [pool("a9", `0x${"99".padStart(64, "0")}::x::X`, "chart")] })],
  ["a pool in play money", /unlisted coin/, withRow("LEAF", { pools: [pool("a9", listedType("TEST_SUI"), "chart")] })],
  ["a coin priced in itself", /unlisted coin/, withRow("LEAF", { pools: [pool("a9", listedType("LEAF"), "chart")] })],
  ["decimals that are text", /decimals invalid_type/, withRow("CENT", { decimals: "2" })],
  ["missing decimals", /decimals invalid_type/, withRow("CENT", { decimals: undefined })],
  ["a listed coin without a category", /LEAF has no category/, withRow("LEAF", { category: null })],
  ["a short coin type", /coin_type invalid_format/, withRow("LEAF", { coin_type: "0xc4::leaf::LEAF" })],
  ["a list without SUI", /SUI is missing/, LISTED_COIN_ROWS.filter((row) => row.symbol !== "SUI")],
  ["a list that does not raise in USDC", /USDC is missing/, withRow("USDC", { raise_order: null })],
  ["USDC under SUI's name", /SUI has another ticker/, withRow("SUI", { symbol: "USDC" }).map((row) => (row.coin_type === USDC_COIN_TYPE ? { ...row, symbol: "SUI" } : row))],
  ["SUI with six decimals", /SUI has other decimals/, withRow("SUI", { decimals: 6 })],
] as const) {
  test(`${reason} is refused, with or without a good list`, () => {
    assert.throws(() => buildCoinCatalog(rows), why);
    const good = coinCatalog();
    assert.throws(() => installCoinCatalog(rows), CoinCatalogInvalid);
    assert.equal(coinCatalog(), good);
  });
}

/** CENT changed, and moved to the top of the list. */
const centFirst = (change: Partial<ListedCoinRow>) => LISTED_COIN_ROWS.map((row) => (row.symbol === "CENT" ? { ...row, ...change, position: 0 } : { ...row, position: row.position + 1 }));

for (const [what, rows, out, wrong] of [
  ["the newer raise coin, when it wears USDC's ticker and stands before USDC", centFirst({ symbol: "usdc" }), ["CENT"], /^two raise coins are called USDC$/],
  ["the other coin, when it has USDC's raise number and stands before USDC", centFirst({ raise_order: 1 }), ["CENT"], /^raise_order is there twice$/],
  ["the newer of two raise coins under one ticker", withRow("BROOK", { symbol: "Cent" }), ["CENT"], /^two raise coins are called CENT$/],
  ["the other coin, when it claims SUI's pool and stands before SUI", centFirst({ pools: LISTED_COIN_ROWS[0]!.pools }), ["CENT"], /^CENT shares a pool$/],
  ["a coin with broken decimals", withRow("LEAF", { decimals: "9" }), ["LEAF"], /decimals invalid_type$/],
  ["a coin without a category", withRow("LEAF", { category: null }), ["LEAF"], /^LEAF has no category$/],
  ["a raise coin that cannot be paid", withRow("CENT", { decimals: 1 }), ["CENT"], /^CENT cannot be raised in/],
  ["a coin with two chart pools", withRow("LEAF", { pools: [pool("a8", SUI_COIN_TYPE, "chart"), pool("a9", SUI_COIN_TYPE, "chart")] }), ["LEAF"], /^LEAF needs one chart pool/],
  ["a coin priced in a coin that is not listed", withRow("LEAF", { pools: [pool("a9", listedType("TEST_SUI"), "chart")] }), ["LEAF"], /^LEAF has a pool in an unlisted coin$/],
  ["the second coin of one pool", withRow("LEAF", { pools: LISTED_COIN_ROWS[3]!.pools }), ["LEAF"], /^LEAF shares a pool$/],
  ["nothing but the copy of a coin that is there twice", [...LISTED_COIN_ROWS, { ...LISTED_COIN_ROWS[1]!, position: 99 }], [], /^coin_type is there twice$/],
] as const) {
  test(`without its wrong coins a refused list leaves out ${what}`, () => {
    clearCoinCatalog();
    const left = withoutWrongCoins(rows);
    const kept = new Set(installCoinCatalog(left.rows).rows.map((row) => row.coin_type));
    assert.deepEqual(symbols(LISTED_COIN_ROWS.filter((row) => !kept.has(row.coin_type))), out);
    assert.equal(left.wrong.length, 1);
    assert.match(left.wrong[0]!, wrong);
  });
}

test("a list without SUI stays refused, also without its wrong coins", () => {
  assert.throws(() => withoutWrongCoins(LISTED_COIN_ROWS.filter((row) => row.symbol !== "SUI")), /SUI is missing/);
  assert.throws(() => withoutWrongCoins(null), /SUI is missing/);
});

test("a known coin keeps its decimals and its raise number while a process runs", () => {
  const good = coinCatalog();
  for (const rows of [withRow("CENT", { decimals: 6 }), withRow("CENT", { raise_order: 11 })]) {
    assert.throws(() => installCoinCatalog(rows), /than before/);
    assert.equal(coinCatalog(), good);
  }
});

test("a coin that left the list, or stopped being a raise coin, comes back with the same numbers", () => {
  installCoinCatalog(LISTED_COIN_ROWS.filter((row) => row.symbol !== "CENT"));
  assert.throws(() => installCoinCatalog(withRow("CENT", { decimals: 6 })), /other decimals than before/);
  installCoinCatalog(withRow("CENT", { raise_order: null }));
  assert.throws(() => installCoinCatalog(withRow("CENT", { raise_order: 11 })), /another raise number than before/);
  const fresh = { ...LISTED_COIN_ROWS[3]!, coin_type: `0x${"c9".padStart(64, "0")}::fresh::FRESH`, symbol: "FRESH", position: 90, raise_order: 8, pools: [] };
  assert.throws(() => installCoinCatalog([...withRow("CENT", { raise_order: null }), fresh]), /raise number of another coin/);
  installCoinCatalog(LISTED_COIN_ROWS);
  assert.equal(coreCoin(listedType("CENT"))?.raiseOrder, 8);
});

test("nobody can change a row of the installed list", () => {
  const [sui] = coinCatalog().rows;
  assert.throws(() => { (sui as { decimals: number }).decimals = 6; }, TypeError);
  assert.throws(() => { (sui!.pools as unknown[]).pop(); }, TypeError);
});

test("an unlisted coin that wears a listed ticker is caught however it writes it", () => {
  const fake = "0x99::usdc::USDC";
  assert.deepEqual(["USDC", "$usdc", "U.S.D.C", "ＵＳＤＣ"].map((symbol) => listedTwin(fake, symbol)?.coinType), Array(4).fill(USDC_COIN_TYPE));
  assert.deepEqual(["USDCX", "FROG", "🐸", ""].map((symbol) => listedTwin(fake, symbol)), Array(4).fill(undefined));
  assert.equal(listedTwin(listedType("LEAF"), "USDC"), undefined, "a listed coin is never a fake of another");
});

const wears = (symbol: string) => listedTwin("0x99::coin::COIN", symbol)?.symbol;

test("characters that look alike read as one ticker, in the fake's and in the listed coin's", () => {
  assert.deepEqual(["SUl", "SU1", "SU|", "S\u00daI"].map(wears), ["SUI", "SUI", "SUI", "SUI"]);
  assert.deepEqual(["BE11", "S0IO", "0ld1e"].map(wears), ["BELL", "SOLO", "OLDIE"]);
});

test("a fake typed on a plain keyboard reads as the ticker it copies", () => {
  const names: Record<string, string> = { BUCK: "USDT", BROOK: "WAL", BELL: "BLUE", MEOW: "DEEP" };
  installCoinCatalog(LISTED_COIN_ROWS.map((row) => ({ ...row, symbol: names[row.symbol] ?? row.symbol })));
  assert.deepEqual(["$USDC", "$usdc", "U5DC", "U$DC", "$U$DC", "$$USDC", "$$U$DC", "US$DC", ".$U$DC", "U$$DC"].map(wears), Array(10).fill("USDC"));
  assert.deepEqual(["$SUI", "$UI", "5UI", "$$UI", "$$$UI", "-$$UI", "\u{1f438}$$UI"].map(wears), Array(7).fill("SUI"));
  assert.deepEqual(["USD7", "U$D7"].map(wears), Array(2).fill("USDT"));
  assert.deepEqual(["D33P", "BLU3", "8LUE"].map(wears), ["DEEP", "BLUE", "BLUE"]);
  assert.deepEqual(["W4L", "W@L", "VVAL"].map(wears), Array(3).fill("WAL"));
});

test("a ticker that copies nothing is left alone, and so is the listed coin itself", () => {
  assert.deepEqual(["X69", "1INCH", "\u{1f438}", "$", ""].map(wears), Array(5).fill(undefined));
  assert.equal(listedTwin(listedType("USDC"), "USDC"), undefined);
});

test("any character that is no A to Z, digit, emoji or plain sign is noticed", () => {
  const letters = ["USD\u0421", "\u0392ELL", "SU\u0131", "CAF\u00c9", "\uff26\uff32\uff2f\uff27", "\u72d7"];
  const boxed = ["\u{1f182}\u{1f184}\u{1f178}", "\u{1f171}LUE", "\u{1f1f8}\u{1f1fa}\u{1f1ee}", "\u24c2EOW"];
  const signs = ["SU\u2502", "S\u222aI", "D\u20ac\u20acP", "USD\u2020", "SU\u3021", "SU|"];
  const hidden = ["\u202eIUS", "SU\u200bI", "SU\u200dI"];
  assert.deepEqual([...letters, ...boxed, ...signs, ...hidden].filter((symbol) => !hasOddCharacter(symbol)), []);
  assert.deepEqual(["USDC", "afSUI", "$usdc", "USDT.e", "SUI-LP", "X69", "1INCH", "\u{1f438}", "\u2764\ufe0f", "\u{1f44d}\u{1f3fd}", "\u{1f9d1}\u200d\u{1f680}", ""].filter(hasOddCharacter), []);
});

test("the order is the list's own, not the order of arrival", () => {
  assert.deepEqual(symbols(buildCoinCatalog(LISTED_COIN_ROWS.toReversed()).coins), symbols(coinCatalog().coins));
});

test("a coin may join the list, leave it, or stop being a raise coin", () => {
  const added = { ...LISTED_COIN_ROWS[3]!, coin_type: `0x${"c9".padStart(64, "0")}::fresh::FRESH`, symbol: "FRESH", position: 90, raise_order: 11, pools: [] };
  installCoinCatalog([...LISTED_COIN_ROWS, added]);
  assert.equal(coreCoin(added.coin_type)?.symbol, "FRESH");
  installCoinCatalog(withRow("CENT", { raise_order: null }));
  assert.equal(coreCoin(added.coin_type), undefined);
  assert.equal(coinCatalog().raise.some((coin) => coin.symbol === "CENT"), false);
});

test("a field this build does not know is no reason to refuse the list", () => {
  installCoinCatalog(withRow("LEAF", { name: "Leaf 2", mood: "calm" } as never));
  assert.equal(coreCoin(listedType("LEAF"))?.name, "Leaf 2");
});

test("a computed value is built once per list and again when the list changes", () => {
  let builds = 0;
  const names = fromCatalog(({ coins }) => { builds += 1; return coins.map((coin) => coin.name); });
  names();
  installCoinCatalog(structuredClone(LISTED_COIN_ROWS));
  assert.equal(names().includes("Leaf"), true);
  assert.equal(builds, 1);
  installCoinCatalog(withRow("LEAF", { name: "Leaf 2" }));
  assert.equal(names().includes("Leaf 2"), true);
  assert.equal(builds, 2);
});
