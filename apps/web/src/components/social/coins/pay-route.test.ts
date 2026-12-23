import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "./coin-model";
import { canTrade, defaultPayCoin, exactInRetry, exactOutAsk, firstPayCoin, firstRoute, grossUp, mostRoutable, nothingCoversText, payAtoms, payKeyCoin, payOrder, reserveShortText, routeCandidates, routedPaidText, routeImpactRefusal, sameCoinType, spendableAtoms, swapPayDefault, type PayNeed } from "./pay-route";

const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
const WAL = "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL";

function coin(coinType: string, symbol: string, decimals: number, whole: number, price: number | null, extra: Partial<WalletCoinView> = {}): WalletCoinView {
  const atoms = BigInt(Math.round(whole * 10 ** decimals));
  return { key: symbol.toLowerCase(), coinType, symbol, name: symbol, decimals, atoms, amount: whole, price, value: price === null ? null : whole * price, iconUrl: null, round: false, presale: null, ...extra };
}

const sui = (whole: number) => coin(SUI_COIN_TYPE, "SUI", 9, whole, 2.5);
const usdc = (whole: number) => coin(USDC_COIN_TYPE, "USDC", 6, whole, 1);
const deep = (whole: number) => coin(DEEP, "DEEP", 6, whole, 0.2);
const wal = (whole: number) => coin(WAL, "WAL", 9, whole, 0.5);

/** 10 USDC worth $10, the payment the tests route. */
const NEED_USDC: PayNeed = { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6, atoms: 10_000_000n, usd: 10 };

test("SUI keeps the gas reserve when it routes, even when Blast pays the fee", () => {
  assert.equal(spendableAtoms(sui(1)), 1_000_000_000n - SUI_FEE_RESERVE_ATOMS);
  assert.equal(spendableAtoms(sui(0.01)), 0n);
  assert.equal(spendableAtoms(sui(3), 2_000_000_000n), 1_000_000_000n - SUI_FEE_RESERVE_ATOMS);
  assert.equal(spendableAtoms(usdc(5)), 5_000_000n);
});

test("gross-up leaves the full amount after the buffer, rounded up", () => {
  assert.equal(grossUp(10_000n, 100, 0), 10_102n);
  assert.equal(grossUp(9_900n, 100, 0), 10_000n);
  assert.equal(grossUp(0n, 50, 0), 0n);
  assert.throws(() => grossUp(1n, 10_000, 0));
});

test("payAtoms rounds up and stays exact for tiny prices and many decimals", () => {
  assert.equal(payAtoms(10, 2.5, 9), 4_000_000_000n);
  assert.equal(payAtoms(10, 3, 9), 3_333_333_334n);
  assert.equal(payAtoms(1, 0.000000123, 18), 8_130_081_300_813_008_130_081_301n);
  assert.equal(payAtoms(1, 0, 9), null);
  assert.equal(payAtoms(1, null, 9), null);
  assert.equal(payAtoms(Number.NaN, 1, 9), null);
});

test("candidates go SUI, then USDC, then the largest balance, then coin type", () => {
  const need: PayNeed = { coinType: "0x1::meme::MEME", symbol: "MEME", decimals: 6, atoms: 1n, usd: 10 };
  const order = routeCandidates([wal(1_000), deep(5_000), usdc(50), sui(10)], need, 100).map(({ coin }) => coin.symbol);
  assert.deepEqual(order, ["SUI", "USDC", "DEEP", "WAL"]);
  const tie = routeCandidates([wal(2_000), deep(5_000)], need, 100).map(({ coin }) => coin.symbol);
  // Both hold $1,000: the lower coin type (0x356a… WAL) goes first.
  assert.deepEqual(tie, ["WAL", "DEEP"]);
});

test("candidates never include the needed coin, a coin with no price, or one that cannot trade", () => {
  const coins = [usdc(100), coin(DEEP, "DEEP", 6, 1_000, null), wal(100), coin(WAL.replace("wal::WAL", "x::X"), "X", 9, 1_000, 1, { metadataAvailable: false })];
  assert.deepEqual(routeCandidates(coins, NEED_USDC, 100).map(({ coin }) => coin.symbol), ["WAL"]);
});

test("SUI that covers only by eating the reserve is skipped; the next coin pays", () => {
  // $10 at $2.5 is 4 SUI, 4.0404 SUI with 1% buffer: 4.05 SUI covers only with the reserve.
  const picked = routeCandidates([sui(4.05), deep(100)], NEED_USDC, 100).map(({ coin }) => coin.symbol);
  assert.deepEqual(picked, ["DEEP"]);
  assert.deepEqual(routeCandidates([sui(4.07)], NEED_USDC, 100).map(({ coin }) => coin.symbol), ["SUI"]);
});

test("a single coin must cover it; two that only cover together are not combined", () => {
  assert.deepEqual(routeCandidates([sui(2), deep(30)], NEED_USDC, 100), []);
  // DEEP gives $6 and SUI $4.95 once its reserve stays; each less the 1% buffer, floored to cents.
  assert.deepEqual(mostRoutable([sui(2), deep(30)], USDC_COIN_TYPE, 100), { usd: 5.94, symbol: "DEEP" });
  assert.deepEqual(mostRoutable([sui(2)], USDC_COIN_TYPE, 100), { usd: 4.9, symbol: "SUI" });
});

test("when nothing covers, Most reads below the need: it takes the same buffer the candidates do", () => {
  // 4.036 SUI keeps 4.016 to spend: $10.04, over the $10 asked, yet short of $10 grown 1%.
  const close = [sui(4.036)];
  assert.deepEqual(routeCandidates(close, NEED_USDC, 100), []);
  const most = mostRoutable(close, USDC_COIN_TYPE, 100)!;
  assert.equal(most.usd, 9.93);
  assert.ok(most.usd < NEED_USDC.usd!);
  assert.equal(nothingCoversText(NEED_USDC, most), "No single coin covers $10.00. Most: $9.93 in SUI. Nothing was sent.");
});

test("an unpriced need has no candidates", () => {
  assert.deepEqual(routeCandidates([sui(100)], { ...NEED_USDC, usd: null }, 100), []);
});

test("the words state the figures", () => {
  assert.equal(routedPaidText({ atoms: 25_000_000_000n, decimals: 9, symbol: "SUI" }, { atoms: 50_120_000n, decimals: 6, symbol: "USDC" }), "25\u00a0SUI → 50.12\u00a0USDC");
  // A dollar coin whose amount prints as its dollars says it once; any other coin, or a mismatch, keeps both.
  assert.equal(nothingCoversText(NEED_USDC, { usd: 8.1, symbol: "SUI" }), "No single coin covers $10.00. Most: $8.10 in SUI. Nothing was sent.");
  assert.equal(nothingCoversText({ ...NEED_USDC, atoms: 10_000_001n }, null), "No single coin covers $10.00. Nothing was sent.");
  assert.equal(nothingCoversText({ ...NEED_USDC, usd: 9.98 }, null), "No single coin covers 10\u00a0USDC ($9.98). Nothing was sent.");
  assert.equal(nothingCoversText({ coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9, atoms: 4_000_000_000n, usd: 10 }, null), "No single coin covers 4\u00a0SUI ($10.00). Nothing was sent.");
  assert.equal(nothingCoversText({ ...NEED_USDC, usd: null }, null), "No single coin covers 10\u00a0USDC. Nothing was sent.");
  assert.equal(routeImpactRefusal(420, 300, "DEEP"), "Paying with DEEP moves its price 4.2%, over the 3% limit. Nothing was sent.");
  assert.equal(routeImpactRefusal(300, 300, "DEEP"), null);
  assert.equal(routeImpactRefusal(301, 300, "DEEP"), "Paying with DEEP moves its price 3.01%, over the 3% limit. Nothing was sent.", "never rounds down to the limit");
  assert.equal(routeImpactRefusal(null, 300, "DEEP"), "Paying with DEEP has an unknown price impact. Nothing was sent.");
});

test("firstRoute tries one coin at a time, at most two, and keeps the last refusal", async () => {
  const candidates = routeCandidates([sui(100), usdc(100), deep(1_000)], { ...NEED_USDC, coinType: "0x1::meme::MEME" }, 100);
  const tried: string[] = [];
  const refused = await firstRoute(candidates, async ({ coin }) => {
    tried.push(coin.symbol);
    return { next: `no ${coin.symbol}` };
  });
  assert.deepEqual(tried, ["SUI", "USDC"]);
  assert.deepEqual(refused, { refusal: "no USDC" });

  const paid = await firstRoute(candidates, async ({ coin }) => coin.symbol === "USDC" ? { ok: coin.symbol } : { next: "no" });
  assert.ok("ok" in paid && paid.ok === "USDC");

  tried.length = 0;
  const stopped = await firstRoute(candidates, async ({ coin }) => {
    tried.push(coin.symbol);
    return { stop: "the sale closed" };
  });
  assert.deepEqual(tried, ["SUI"]);
  assert.deepEqual(stopped, { refusal: "the sale closed" });
});

test("firstRoute stops once the budget is spent", async () => {
  const candidates = routeCandidates([sui(100), usdc(100)], { ...NEED_USDC, coinType: "0x1::meme::MEME" }, 100);
  let clock = 0;
  const tried: string[] = [];
  const result = await firstRoute(candidates, async ({ coin }) => {
    tried.push(coin.symbol);
    clock += 9_000;
    return { next: "slow" };
  }, { now: () => clock });
  assert.deepEqual(tried, ["SUI"]);
  assert.deepEqual(result, { refusal: "slow" });
});

test("gross-up takes slippage and fee together: 0.5% and 0.3% keep 99.2%", () => {
  assert.equal(grossUp(992n, 50, 30), 1_000n);
  assert.equal(grossUp(10_000n, 50, 30), 10_081n);
  assert.throws(() => grossUp(1n, 5_000, 5_000));
});

test("an exact-out ask covers slippage plus 10 bps of re-route drift and one atom", () => {
  // ⌈10,000,000 × 10⁴ ÷ 9,950⌉ = 10,050,252; × 1.001 → 10,060,303 (ceil); + 1.
  assert.equal(exactOutAsk(10_000_000n, 50), 10_060_304n);
  assert.equal(exactOutAsk(1n, 50), 4n, "every step rounds up: 2, then 3, then one more");
  assert.throws(() => exactOutAsk(1n, 10_000));
});

test("a near miss's retry scales the input so its output reaches the ask, plus one atom", () => {
  assert.equal(exactInRetry(4_000_000_000n, 10_060_304n, 10_000_000n), 4_024_121_601n);
  assert.equal(exactInRetry(3n, 10n, 3n), 11n);
  assert.throws(() => exactInRetry(1n, 1n, 0n));
});

test("coin types compare normalized; a malformed type matches nothing; a coin with unknown decimals cannot trade", () => {
  assert.ok(sameCoinType("0x2::sui::SUI", SUI_COIN_TYPE));
  assert.ok(!sameCoinType("not a type", "not a type"));
  assert.ok(canTrade(deep(1)));
  assert.ok(!canTrade({ ...deep(1), metadataAvailable: false }));
  assert.ok(!canTrade({ ...deep(1), presale: { presaleId: "p", venue: "", trading: false, multiple: null } }));
});

test("firstRoute counts the quotes each try used: a short balance is free, a near-miss retry costs two", async () => {
  const candidates = routeCandidates([sui(100), usdc(100), deep(1_000), wal(1_000)], { ...NEED_USDC, coinType: "0x1::meme::MEME" }, 100);
  const tried: string[] = [];
  const allowances: number[] = [];
  const result = await firstRoute(candidates, async ({ coin }, { quotesLeft }) => {
    tried.push(coin.symbol);
    allowances.push(quotesLeft);
    return coin.symbol === "SUI" ? { next: "short", quotes: 0 } : { next: `retried ${coin.symbol}`, quotes: 2 };
  });
  assert.deepEqual(tried, ["SUI", "USDC"]);
  assert.deepEqual(allowances, [2, 2]);
  assert.deepEqual(result, { refusal: "retried USDC" });
});

test("a routed payment's words round its ragged amounts; the explorer keeps the exact figures", () => {
  assert.equal(routedPaidText({ atoms: 23_538_446_844n, decimals: 9, symbol: "SUI" }, { atoms: 50_050_002n, decimals: 6, symbol: "USDC" }), "23.54\u00a0SUI → 50.05\u00a0USDC");
  assert.equal(routedPaidText({ atoms: 18_400_123_456_789n, decimals: 9, symbol: "WAL" }, { atoms: 4_200n, decimals: 6, symbol: "USDC" }), "18,400\u00a0WAL → 0.0042\u00a0USDC");
  assert.equal(routedPaidText({ atoms: 50n, decimals: 6, symbol: "DEEP" }, { atoms: 2_100_000_000_000_000n, decimals: 9, symbol: "LUMN" }), "<0.0001\u00a0DEEP → 2.1M\u00a0LUMN");
});

// ---- Ticket defaults (amounts in atoms)

const MEME = "0x" + "e".repeat(64) + "::meme::MEME";

function heldCoin(coinType: string, symbol: string, decimals: number, atoms: bigint, price: number | null, extra: Partial<WalletCoinView> = {}): WalletCoinView {
  const amount = Number(atoms) / 10 ** decimals;
  const key = symbol === "SUI" || symbol === "USDC" ? symbol.toLowerCase() : coinType;
  return { key, coinType, symbol, name: symbol, decimals, atoms, amount, price, value: price === null ? null : amount * price, iconUrl: null, round: false, presale: null, ...extra };
}

const suiAtoms = (atoms: bigint) => heldCoin(SUI_COIN_TYPE, "SUI", 9, atoms, 2.5);
const usdcAtoms = (atoms: bigint) => heldCoin(USDC_COIN_TYPE, "USDC", 6, atoms, 1);
const deepAtoms = (atoms: bigint) => heldCoin(DEEP, "DEEP", 6, atoms, 0.2);
const walAtoms = (atoms: bigint) => heldCoin(WAL, "WAL", 9, atoms, 0.5);

test("payOrder: SUI first even without a price, USDC second, equal values by coin type, SUI with nothing spendable left out", () => {
  const unpricedSui = { ...suiAtoms(3_000_000_000n), price: null, value: null };
  const order = (coins: readonly WalletCoinView[]) => payOrder(coins, MEME).map(entry => entry.symbol);
  assert.deepEqual(order([deepAtoms(1_000_000_000n), usdcAtoms(1n), unpricedSui]), ["SUI", "USDC", "DEEP"]);
  // WAL and DEEP both $200: the lower coin type goes first.
  const tied = order([heldCoin(WAL, "WAL", 9, 400_000_000_000n, 0.5), heldCoin(DEEP, "DEEP", 6, 1_000_000_000n, 0.2)]);
  assert.deepEqual(tied, DEEP < WAL ? ["DEEP", "WAL"] : ["WAL", "DEEP"]);
  // SUI at its gas reserve has 0 spendable: not in the order at all.
  assert.deepEqual(order([suiAtoms(SUI_FEE_RESERVE_ATOMS), usdcAtoms(1n)]), ["USDC"]);
  assert.deepEqual(order([suiAtoms(SUI_FEE_RESERVE_ATOMS)]), []);
});

test("the first pay coin follows SUI → USDC → largest dollar balance, never the needed coin", () => {
  assert.equal(firstPayCoin([deepAtoms(900_000_000n), usdcAtoms(5_000_000n), suiAtoms(2_000_000_000n)], MEME)?.symbol, "SUI");
  assert.equal(firstPayCoin([deepAtoms(900_000_000n), usdcAtoms(5_000_000n), suiAtoms(2_000_000_000n)], SUI_COIN_TYPE)?.symbol, "USDC");
  // DEEP $180 beats WAL $50 once SUI and USDC are out.
  assert.equal(firstPayCoin([walAtoms(100_000_000_000n), deepAtoms(900_000_000n)], USDC_COIN_TYPE)?.symbol, "DEEP");
});

test("SUI at or below its gas reserve, unpriced long-tail and untradable coins never pay; SUI needs no price", () => {
  assert.equal(firstPayCoin([suiAtoms(SUI_FEE_RESERVE_ATOMS), usdcAtoms(1n)], MEME)?.symbol, "USDC");
  assert.equal(firstPayCoin([suiAtoms(SUI_FEE_RESERVE_ATOMS + 1n)], MEME)?.symbol, "SUI");
  assert.equal(firstPayCoin([{ ...suiAtoms(3_000_000_000n), price: null, value: null }, usdcAtoms(5_000_000n)], MEME)?.symbol, "SUI", "SUI ranks first without a price");
  assert.equal(firstPayCoin([heldCoin(WAL, "WAL", 9, 5n, null), usdcAtoms(0n)], MEME), null);
  assert.equal(firstPayCoin([deepAtoms(1_000_000n), { ...walAtoms(10n ** 12n), presale: { presaleId: "p", venue: "cetus", trading: false, multiple: null } }], MEME)?.symbol, "DEEP");
});

test("a ticket's default is undecided until both reads land, the quote coin while it can spend, else the routing pick", () => {
  const coins = [usdcAtoms(5_000_000n), suiAtoms(3_000_000_000n)];
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, null, coins), undefined, "quote balance unread");
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, 1n, null), null, "the quote coin has something: pay with it");
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, 0n, null), undefined, "wallet coins unread");
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, 0n, coins)?.symbol, "SUI");
  // A SUI quote coin with nothing spendable (its reserves already off) routes from USDC.
  assert.equal(defaultPayCoin(SUI_COIN_TYPE, 0n, coins)?.symbol, "USDC");
  assert.equal(defaultPayCoin(SUI_COIN_TYPE, 0n, [suiAtoms(0n)]), null, "nothing routes: the quote coin, and its own shortfall");
});

test("the routing order ranks long-tail coins by dollar value, ties by coin type, each type once", () => {
  const twin = heldCoin(DEEP, "DEEP", 6, 1_000_000_000n, 0.2);
  const order = payOrder([walAtoms(800_000_000_000n), deepAtoms(1_000_000_000n), twin, usdcAtoms(1n), suiAtoms(SUI_FEE_RESERVE_ATOMS + 5n)], MEME).map(entry => entry.symbol);
  assert.deepEqual(order, ["SUI", "USDC", "WAL", "DEEP"]);
  const even = payOrder([heldCoin(WAL, "WAL", 9, 400_000_000_000n, 0.5), heldCoin(DEEP, "DEEP", 6, 1_000_000_000n, 0.2)], MEME).map(entry => entry.symbol);
  assert.deepEqual(even, [DEEP < WAL ? "DEEP" : "WAL", DEEP < WAL ? "WAL" : "DEEP"], "$200 each: coin type decides");
});

test("a SUI shortfall says what may pay and what stays for gas", () => {
  assert.equal(reserveShortText({ symbol: "SUI", decimals: 9 }, 1_000_000_000n, 980_000_000n), "Not enough SUI: up to 0.98\u00a0SUI can pay, 0.02\u00a0SUI stays for gas.");
  assert.equal(reserveShortText({ symbol: "SUI", decimals: 9 }, 10_000_000n, 0n), "Not enough SUI: up to 0\u00a0SUI can pay, 0.01\u00a0SUI stays for gas.");
});

test("a direct swap pays with the routing pick, else the first base coin that is not the traded coin", () => {
  assert.equal(swapPayDefault([suiAtoms(3_000_000_000n), usdcAtoms(5_000_000n)], MEME).symbol, "SUI");
  assert.equal(swapPayDefault([usdcAtoms(5_000_000n), deepAtoms(900_000_000n)], MEME).symbol, "USDC");
  assert.equal(swapPayDefault([], MEME).symbol, "USDC", "an unread wallet is no evidence that SUI can pay");
  assert.equal(swapPayDefault([], USDC_COIN_TYPE).symbol, "SUI");
});

test("Home's ⚡ pay key finds its wallet coin by key or coin type", () => {
  const coins = [usdcAtoms(5_000_000n), deepAtoms(900_000_000n)];
  assert.equal(payKeyCoin(coins, "usdc")?.symbol, "USDC");
  assert.equal(payKeyCoin(coins, DEEP)?.symbol, "DEEP");
  assert.equal(payKeyCoin(coins, WAL), null);
});

test("routeCandidates keeps its pre-payOrder output: dedupe, drops and order, case by case", () => {
  const MEME: PayNeed = { coinType: "0x1::meme::MEME", symbol: "MEME", decimals: 6, atoms: 1n, usd: 10 };
  const picks = (coins: readonly WalletCoinView[], need: PayNeed = NEED_USDC) =>
    routeCandidates(coins, need, 100).map(({ coin: c }) => `${c.symbol}:${c.atoms}`);
  const cases: ReadonlyArray<readonly [string, readonly WalletCoinView[], PayNeed, readonly string[]]> = [
    ["a duplicate type: the first holding with atoms is the one considered", [deep(100), deep(5_000)], NEED_USDC, ["DEEP:100000000"]],
    ["a duplicate whose first holding cannot cover: the type is spent, the second is not tried", [deep(10), deep(5_000)], NEED_USDC, []],
    ["a zero-balance first duplicate does not spend the type", [deep(0), deep(5_000)], NEED_USDC, ["DEEP:5000000000"]],
    ["an unpriced first duplicate spends the type", [coin(DEEP, "DEEP", 6, 1_000, null), deep(5_000)], NEED_USDC, []],
    ["the needed coin never pays itself", [usdc(100), deep(100)], NEED_USDC, ["DEEP:100000000"]],
    ["short and long SUI types are one type", [coin("0x2::sui::SUI", "SUI", 9, 10, 2.5), sui(20)], MEME, ["SUI:10000000000"]],
    ["SUI at its reserve has nothing to route", [sui(0.02), usdc(50)], MEME, ["USDC:50000000"]],
    ["unpriced SUI is ranked first but cannot be sized, so it drops", [coin(SUI_COIN_TYPE, "SUI", 9, 10, null), usdc(50)], MEME, ["USDC:50000000"]],
    ["a malformed type is skipped", [coin("not a type", "BAD", 6, 1_000, 1), usdc(50)], MEME, ["USDC:50000000"]],
    ["order: SUI, USDC, then dollar value, then coin type", [wal(2_000), deep(5_000), usdc(50), sui(10), wal(1)], MEME, ["SUI:10000000000", "USDC:50000000", "WAL:2000000000000", "DEEP:5000000000"]],
  ];
  for (const [name, coins, need, expected] of cases) assert.deepEqual(picks(coins, need), expected, name);
});
