import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "./coin-model";
import { defaultPayCoin, firstPayCoin, payKeyCoin, payOrder, reserveShortText, swapPayDefault } from "./pay-default";

const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
const WAL = "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL";
const MEME = "0x" + "e".repeat(64) + "::meme::MEME";

function coin(coinType: string, symbol: string, decimals: number, atoms: bigint, price: number | null, extra: Partial<WalletCoinView> = {}): WalletCoinView {
  const amount = Number(atoms) / 10 ** decimals;
  const key = symbol === "SUI" || symbol === "USDC" ? symbol.toLowerCase() : coinType;
  return { key, coinType, symbol, name: symbol, decimals, atoms, amount, price, value: price === null ? null : amount * price, iconUrl: null, round: false, presale: null, ...extra };
}

const sui = (atoms: bigint) => coin(SUI_COIN_TYPE, "SUI", 9, atoms, 2.5);
const usdc = (atoms: bigint) => coin(USDC_COIN_TYPE, "USDC", 6, atoms, 1);
const deep = (atoms: bigint) => coin(DEEP, "DEEP", 6, atoms, 0.2);
const wal = (atoms: bigint) => coin(WAL, "WAL", 9, atoms, 0.5);

test("the first pay coin follows SUI → USDC → largest dollar balance, never the needed coin", () => {
  assert.equal(firstPayCoin([deep(900_000_000n), usdc(5_000_000n), sui(2_000_000_000n)], MEME)?.symbol, "SUI");
  assert.equal(firstPayCoin([deep(900_000_000n), usdc(5_000_000n), sui(2_000_000_000n)], SUI_COIN_TYPE)?.symbol, "USDC");
  // DEEP $180 beats WAL $50 once SUI and USDC are out.
  assert.equal(firstPayCoin([wal(100_000_000_000n), deep(900_000_000n)], USDC_COIN_TYPE)?.symbol, "DEEP");
});

test("SUI at or below its gas reserve, unpriced long-tail and untradable coins never pay; SUI needs no price", () => {
  assert.equal(firstPayCoin([sui(SUI_FEE_RESERVE_ATOMS), usdc(1n)], MEME)?.symbol, "USDC");
  assert.equal(firstPayCoin([sui(SUI_FEE_RESERVE_ATOMS + 1n)], MEME)?.symbol, "SUI");
  assert.equal(firstPayCoin([{ ...sui(3_000_000_000n), price: null, value: null }, usdc(5_000_000n)], MEME)?.symbol, "SUI", "SUI ranks first without a price");
  assert.equal(firstPayCoin([coin(WAL, "WAL", 9, 5n, null), usdc(0n)], MEME), null);
  assert.equal(firstPayCoin([deep(1_000_000n), { ...wal(10n ** 12n), presale: { presaleId: "p", venue: "cetus", trading: false, multiple: null } }], MEME)?.symbol, "DEEP");
});

test("a ticket's default is undecided until both reads land, the quote coin while it can spend, else the routing pick", () => {
  const coins = [usdc(5_000_000n), sui(3_000_000_000n)];
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, null, coins), undefined, "quote balance unread");
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, 1n, null), null, "the quote coin has something: pay with it");
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, 0n, null), undefined, "wallet coins unread");
  assert.equal(defaultPayCoin(USDC_COIN_TYPE, 0n, coins)?.symbol, "SUI");
  // A SUI quote coin with nothing spendable (its reserves already off) routes from USDC.
  assert.equal(defaultPayCoin(SUI_COIN_TYPE, 0n, coins)?.symbol, "USDC");
  assert.equal(defaultPayCoin(SUI_COIN_TYPE, 0n, [sui(0n)]), null, "nothing routes: the quote coin, and its own shortfall");
});

test("the routing order ranks long-tail coins by dollar value, ties by coin type, each type once", () => {
  const twin = coin(DEEP, "DEEP", 6, 1_000_000_000n, 0.2);
  const order = payOrder([wal(800_000_000_000n), deep(1_000_000_000n), twin, usdc(1n), sui(SUI_FEE_RESERVE_ATOMS + 5n)], MEME).map(entry => entry.symbol);
  assert.deepEqual(order, ["SUI", "USDC", "WAL", "DEEP"]);
  const even = payOrder([coin(WAL, "WAL", 9, 400_000_000_000n, 0.5), coin(DEEP, "DEEP", 6, 1_000_000_000n, 0.2)], MEME).map(entry => entry.symbol);
  assert.deepEqual(even, [DEEP < WAL ? "DEEP" : "WAL", DEEP < WAL ? "WAL" : "DEEP"], "$200 each: coin type decides");
});

test("a SUI shortfall says what may pay and what stays for gas", () => {
  assert.equal(reserveShortText({ symbol: "SUI", decimals: 9 }, 1_000_000_000n, 980_000_000n), "Not enough SUI: up to 0.98\u00a0SUI can pay, 0.02\u00a0SUI stays for gas.");
  assert.equal(reserveShortText({ symbol: "SUI", decimals: 9 }, 10_000_000n, 0n), "Not enough SUI: up to 0\u00a0SUI can pay, 0.01\u00a0SUI stays for gas.");
});

test("a direct swap pays with the routing pick, else the first base coin that is not the traded coin", () => {
  assert.equal(swapPayDefault([sui(3_000_000_000n), usdc(5_000_000n)], MEME).symbol, "SUI");
  assert.equal(swapPayDefault([usdc(5_000_000n), deep(900_000_000n)], MEME).symbol, "USDC");
  assert.equal(swapPayDefault([], MEME).symbol, "USDC", "an unread wallet is no evidence that SUI can pay");
  assert.equal(swapPayDefault([], USDC_COIN_TYPE).symbol, "SUI");
});

test("Home's ⚡ pay key finds its wallet coin by key or coin type", () => {
  const coins = [usdc(5_000_000n), deep(900_000_000n)];
  assert.equal(payKeyCoin(coins, "usdc")?.symbol, "USDC");
  assert.equal(payKeyCoin(coins, DEEP)?.symbol, "DEEP");
  assert.equal(payKeyCoin(coins, WAL), null);
});
