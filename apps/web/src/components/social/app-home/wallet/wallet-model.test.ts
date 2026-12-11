import assert from "node:assert/strict";
import test from "node:test";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { cleanAmount, kfmt, presetText, qrPath, rowAria, shortAddress, shortUsd, usd, withdrawForm, withdrawRows, type WithdrawInput } from "./wallet-model.ts";

const OWN = "0x" + "a".repeat(64);
const FRIEND = "0x" + "b".repeat(64);
const coin = (over: Partial<WalletCoinView>): WalletCoinView => ({
  key: "sui", coinType: "0x2::sui::SUI", symbol: "SUI", name: "Sui", decimals: 9, atoms: 140_100_000_000n, amount: 140.1,
  price: 3.2, value: 448.32, iconUrl: null, round: true, presale: null, ...over,
});
const SUI = coin({});
const AUG = coin({ key: "p1", coinType: "0x1::aug::AUG", symbol: "AUG", name: "August", decimals: 6, atoms: 29_040_000_000_000n, amount: 29_040_000, price: 0.000148, value: 4298.42, round: false });
const form = (over: Partial<WithdrawInput>) => withdrawForm({ coin: SUI, fee: "sponsored", own: OWN, amount: "", to: "", lookup: null, count: 0, sending: false, failure: null, ...over });

test("formats amounts and dollars as the board does", () => {
  assert.equal(kfmt(29_040_000), "29.04M");
  assert.equal(kfmt(15_190), "15.2K");
  assert.equal(kfmt(140.1), "140.1");
  assert.equal(kfmt(1.23456), "1.235");
  assert.equal(kfmt(0.000123), "0.00012");
  // Dust is never a rounded "0": a balance that reads 0 cannot be told from an empty wallet.
  assert.equal(kfmt(0), "0");
  assert.equal(kfmt(0.00001), "0.00001");
  assert.equal(kfmt(0.000004), "<0.00001");
  assert.equal(kfmt(1e-9), "<0.00001");
  // No tier prints a figure the tier above owns.
  assert.equal(kfmt(999_950), "1M");
  assert.equal(kfmt(999_999_999), "1B");
  assert.equal(kfmt(1e12), "1T");
  assert.equal(kfmt(1.5e12), "1.5T");
  assert.equal(usd(1930.12), "$1,930.12");
  assert.equal(shortUsd(12_345), "$12.3K");
  assert.equal(shortAddress(OWN), "0xaaaa…aaaa");
  assert.equal(shortAddress("0x12"), "0x12");
  assert.equal(cleanAmount("1a2.3.4"), "12.34");
});

test("lists cash first, then held coins by value, and finds them by ticker or name", () => {
  const empty = coin({ key: "x", symbol: "ZERO", atoms: 0n, value: 0 });
  const usdc = coin({ key: "usdc", coinType: "0x2::usdc::USDC", symbol: "USDC", name: "USD Coin", decimals: 6, atoms: 3_371_000n, amount: 3.371, price: 1, value: 3.37 });
  // The portfolio drawer pins SUI and USDC above your coins; Withdraw lists the same holdings the same way.
  assert.deepEqual(withdrawRows([AUG, usdc, empty, SUI], "").map((c) => c.symbol), ["SUI", "USDC", "AUG"]);
  assert.deepEqual(withdrawRows([SUI, empty, AUG], "").map((c) => c.symbol), ["SUI", "AUG"]);
  assert.deepEqual(withdrawRows([SUI, AUG], "augu").map((c) => c.symbol), ["AUG"]);
  assert.deepEqual(withdrawRows([SUI, AUG], "nope"), []);
  assert.equal(rowAria(AUG), "AUG, 29.04M, worth $4,298.42. Withdraw");
});

test("presets cut to the board's places and Max sends the exact balance", () => {
  assert.equal(presetText(SUI, SUI.atoms, 25), "35.025");
  assert.equal(presetText(SUI, 140_123_456_789n, 100), "140.123456789");
  assert.equal(presetText(AUG, AUG.atoms, 50), "14520000");
  assert.equal(presetText(AUG, 3n, 25), "0");
});

test("the form asks for an amount, then an address, then names the send", () => {
  assert.equal(form({}).label, "Enter an amount");
  assert.equal(form({}).focus, "amount");
  assert.equal(form({ amount: "2" }).label, "Enter an address");
  assert.equal(form({ amount: "2" }).focus, "to");
  const ready = form({ amount: "2", to: FRIEND });
  assert.equal(ready.label, "Withdraw 2 SUI");
  assert.equal(ready.off, false);
  assert.deepEqual(ready.line, { text: "Send 2 SUI ($6.40) to 0xbbbb…bbbb. Transfers can’t be reversed.", err: false });
  assert.equal(ready.ready?.atoms, 2_000_000_000n);
  assert.equal(ready.ready?.recipient, FRIEND);
});

test("the form names each mistake", () => {
  const over = form({ amount: "999", to: FRIEND });
  assert.equal(over.label, "Not enough SUI");
  assert.deepEqual(over.line, { text: "Not enough SUI. You have 140.1.", err: true });
  assert.equal(over.amountBad, true);
  assert.equal(form({ amount: "1", to: "0x12" }).line.text, "Use a 0x address (64 characters) or a name.sui.");
  assert.equal(form({ amount: "1", to: OWN }).line.text, "That is your Blast wallet. Use another address.");
  assert.equal(form({ amount: "1", to: OWN }).toBad, true);
  const usdc = coin({ key: "usdc", symbol: "USDC", decimals: 6, atoms: 5_000_000n, amount: 5, price: 1 });
  assert.equal(form({ coin: usdc, amount: "0.001", to: FRIEND }).line.text, "Send at least 0.01 USDC.");
});

test("a name.sui sends only once it resolves", () => {
  const pending = form({ amount: "1", to: "Pal.sui", lookup: { name: "pal.sui", status: "pending", address: null } });
  assert.equal(pending.resolved, "pal.sui → …");
  assert.equal(pending.ready, null);
  const found = form({ amount: "1", to: "pal.sui", lookup: { name: "pal.sui", status: "resolved", address: FRIEND } });
  assert.equal(found.resolved, "pal.sui → 0xbbbb…bbbb");
  assert.equal(found.ready?.recipient, FRIEND);
  assert.equal(form({ amount: "1", to: "pal.sui", lookup: { name: "pal.sui", status: "missing", address: null } }).line.text, "No wallet uses pal.sui. Check the name.");
  assert.equal(form({ amount: "1", to: "pal.sui", lookup: { name: "old.sui", status: "resolved", address: FRIEND } }).ready, null);
});

test("counting and sending hold the form and keep failures until it changes", () => {
  const counting = form({ amount: "2", to: FRIEND, count: 3 });
  assert.equal(counting.label, "Sending in 3");
  assert.equal(counting.line.text, "");
  assert.equal(counting.off, false);
  assert.equal(counting.announce, "Sending 2 SUI in 3 seconds. Undo to cancel.");
  assert.equal(form({ amount: "2", to: FRIEND, sending: true }).label, "Sending");
  assert.deepEqual(form({ amount: "2", to: FRIEND, failure: { message: "The wallet could not sign.", cancelled: false } }).line, { text: "The wallet could not sign.", err: true });
  assert.deepEqual(form({ amount: "2", to: FRIEND, failure: { message: "Withdrawal cancelled. Nothing was sent.", cancelled: true } }).line, { text: "Withdrawal cancelled. Nothing was sent.", err: false }, "a cancel is no error");
});

test("the QR leaves the coin mark's middle clear", () => {
  const all = Array.from({ length: 29 }, () => Array.from({ length: 29 }, () => true));
  const { d, size } = qrPath(all);
  assert.equal(size, 29);
  assert.ok(d.startsWith("M0 0h1v1h-1z"));
  assert.ok(!d.includes("M14 14h"));
});
