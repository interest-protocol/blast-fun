import assert from "node:assert/strict";
import test from "node:test";

import { listedType } from "../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import type { WalletCoinView } from "../../coins/coin-model.ts";
import { ODD_AMOUNTS } from "../../../../../test/fixtures/social/odd-amounts.ts";
import { plainText } from "../../trade/trade-ticket.ts";
import { heldCoinRow, heldCoins, kfmt, presetText, qrPath, shortAddress, shortUsd, usd, withdrawForm, type WithdrawInput } from "./wallet-model.ts";

const OWN = "0x" + "a".repeat(64);
const FRIEND = "0x" + "b".repeat(64);
const coin = (over: Partial<WalletCoinView>): WalletCoinView => ({
  key: "sui", coinType: "0x2::sui::SUI", symbol: "SUI", name: "Sui", decimals: 9, atoms: 140_100_000_000n, amount: 140.1,
  price: 3.2, value: 448.32, iconUrl: null, round: true, presale: null, ...over,
});
const SUI = coin({});
const AUG = coin({ key: "p1", coinType: "0x1::aug::AUG", symbol: "AUG", name: "August", decimals: 6, atoms: 29_040_000_000_000n, amount: 29_040_000, price: 0.000148, value: 4298.42, round: false });
const form = (over: Partial<WithdrawInput>) => withdrawForm({ coin: SUI, fee: "sponsored", own: OWN, amount: "", to: "", lookup: null, count: 0, sending: false, failure: null, ...over }, {
  focus: (field) => pressed.push(field),
  retryName: () => pressed.push("name"),
  retryDetails: () => pressed.push("details"),
});
const pressed: string[] = [];
/** The button's words, whether they carry the warning mark, and where a press on them leads. */
const reason = (over: Partial<WithdrawInput>) => {
  const { reason: words, tone, fix, goTo } = form(over).block!;
  (fix ?? goTo)!();
  return [words, ...(tone ? [tone] : []), pressed.pop()];
};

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
});

// Astra, 2026-12-31: Max of 1.0004 SUI said "Withdraw 1 SUI".
test("the button, the line and the receipt name every digit that is sent", () => {
  const view = form({ amount: "1.000412345", to: FRIEND });
  assert.deepEqual([view.verb, view.line.text, view.ready!.amountText], ["Withdraw 1.000412345 SUI", "Send 1.000412345 SUI ($3.20) to", "1.000412345 SUI"]);
  assert.equal(form({ coin: AUG, amount: "15190.5", to: FRIEND }).verb, "Withdraw 15,190.5 AUG");
});

test("lists cash first, then held coins by value, and finds them by ticker or name", () => {
  const empty = coin({ key: "x", symbol: "ZERO", atoms: 0n, value: 0 });
  const usdc = coin({ key: "usdc", coinType: "0x2::usdc::USDC", symbol: "USDC", name: "USD Coin", decimals: 6, atoms: 3_371_000n, amount: 3.371, price: 1, value: 3.37 });
  // The portfolio drawer pins SUI and USDC above your coins; Withdraw lists the same holdings the same way.
  assert.deepEqual(heldCoins([AUG, usdc, empty, SUI], "").map((c) => c.symbol), ["SUI", "USDC", "AUG"]);
  assert.deepEqual(heldCoins([SUI, empty, AUG], "").map((c) => c.symbol), ["SUI", "AUG"]);
  assert.deepEqual(heldCoins([SUI, AUG], "augu").map((c) => c.symbol), ["AUG"]);
  assert.deepEqual(heldCoins([SUI, AUG], "nope"), []);
  assert.equal(heldCoinRow(AUG, false, "Withdraw").aria, "AUG, 29.04M, worth $4,298.42. Withdraw");
  const unknown = heldCoinRow({ ...AUG, value: null, metadataAvailable: false }, false, "Withdraw");
  assert.deepEqual([unknown.amount, unknown.usd, unknown.aria], ["", "", "AUG. Withdraw"], "no amount without the coin's decimals");
  assert.equal(heldCoinRow({ ...AUG, verifiedTeam: true }, false, "Withdraw").aria, "AUG, Verified, 29.04M, worth $4,298.42. Withdraw");
  assert.equal(heldCoinRow({ ...AUG, coinType: listedType("BELL") }, false, "Withdraw").aria, "AUG, Verified community, 29.04M, worth $4,298.42. Withdraw");
});

test("presets cut to the board's places and Max sends the exact balance", () => {
  assert.equal(presetText(SUI, SUI.atoms, 25), "35.025");
  assert.equal(presetText(SUI, 140_123_456_789n, 100), "140.123456789");
  assert.equal(presetText(AUG, AUG.atoms, 50), "14520000");
  assert.equal(presetText(AUG, 3n, 25), "0");
});

test("the button asks for an amount, then an address, then names the send", () => {
  assert.deepEqual(reason({}), ["Enter an amount", "amount"]);
  assert.deepEqual(reason({ amount: "2" }), ["Enter an address", "to"]);
  const ready = form({ amount: "2", to: FRIEND });
  assert.deepEqual([ready.verb, ready.block, ready.waiting], ["Withdraw 2 SUI", null, false]);
  assert.deepEqual(ready.line, { text: "Send 2 SUI ($6.40) to", address: FRIEND, err: false }, "the whole address, never its two ends");
  assert.equal(ready.ready?.atoms, 2_000_000_000n);
  assert.equal(ready.ready?.recipient, FRIEND);
});

test("the button names each mistake, before what is still missing, and none can be sent", () => {
  const usdc = coin({ key: "usdc", symbol: "USDC", decimals: 6, atoms: 5_000_000n, amount: 5, price: 1 });
  const lookup = (status: "missing" | "error") => ({ name: "pal.sui", status, address: null });
  for (const [over, expected] of [
    [{ amount: "999", to: FRIEND }, ["Not enough SUI", "wrong", "amount"]],
    [{ coin: usdc, amount: "0.001", to: FRIEND }, ["Send at least 0.01 USDC", "wrong", "amount"]],
    [{ to: "0x12" }, ["Use a 0x address or name.sui", "wrong", "to"]],
    [{ amount: "999", to: "0x12" }, ["Not enough SUI", "wrong", "amount"]],
    [{ coin: usdc, amount: "0.001", to: "0x12" }, ["Use a 0x address or name.sui", "wrong", "to"]],
    [{ amount: "1", to: OWN }, ["That is your own address", "wrong", "to"]],
    [{ amount: "1", to: ` 0x${"0".repeat(64)} ` }, ["That is not a wallet", "wrong", "to"]],
    [{ amount: "1", to: "gone.sui", lookup: { name: "gone.sui", status: "resolved", address: `0x${"0".repeat(64)}` } }, ["That is not a wallet", "wrong", "to"]],
    [{ amount: "1", to: "pal.sui", lookup: lookup("missing") }, ["No wallet uses that name", "wrong", "to"]],
    [{ amount: "1", to: "pal.sui", lookup: lookup("error") }, ["That name didn’t load. Try again", "name"]],
  ] satisfies [Partial<WithdrawInput>, string[]][]) {
    assert.deepEqual(reason(over), expected);
    const { ready, line, amountBad, toBad } = form(over);
    assert.deepEqual([ready, line], [null, { text: "", address: null, err: false }]);
    assert.deepEqual([amountBad, toBad], expected.at(-1) === "amount" ? [true, false] : [false, true], "only the field the button names is marked");
  }
});

// Fails if Withdraw sends 5 for "-5", 13 for "1e-3", or an amount cut to the coin's decimals: a transfer can't be undone.
for (const [text, words] of ODD_AMOUNTS) {
  test(`an amount of ${text} is refused as typed, and only its field is marked`, () => {
    assert.equal(plainText(text), text, "the field keeps it, so what is wrong can be seen");
    // Said before a wrong address too: the amount is the first thing on the form.
    for (const to of [FRIEND, "0x12", ""]) {
      const over = { coin: AUG, amount: plainText(text), to };
      assert.deepEqual(reason(over), [words, "wrong", "amount"]);
      const { ready, line, amountBad, toBad } = form(over);
      assert.deepEqual([ready, line.text, amountBad, toBad], [null, "", true, false]);
    }
  });
}

test("a name.sui sends only once it resolves", () => {
  const pending = form({ amount: "1", to: "Pal.sui", lookup: { name: "pal.sui", status: "pending", address: null } });
  assert.deepEqual([pending.line.address, pending.ready, pending.block, pending.waiting], [null, null, null, "Looking up pal.sui"]);
  const found = form({ amount: "1", to: "pal.sui", lookup: { name: "pal.sui", status: "resolved", address: FRIEND } });
  assert.deepEqual(found.line, { text: "Send 1 SUI ($3.20) to pal.sui", address: FRIEND, err: false }, "the name, and the whole address it leads to");
  assert.equal(found.ready?.recipient, FRIEND);
  assert.equal(form({ amount: "1", to: "Pay.alice.sui", lookup: { name: "pay.alice.sui", status: "resolved", address: FRIEND } }).ready?.toText, "pay.alice.sui");
  // On Blast @alice is a trader, and alice.sui can belong to somebody else.
  for (const [to, name] of [["@alice", "alice.sui"], ["pay@alice", "pay.alice.sui"]] as const) {
    const handle = { amount: "1", to, lookup: { name, status: "resolved", address: FRIEND } } as const;
    assert.equal(form(handle).ready, null, to);
    assert.deepEqual(reason(handle), ["Use a 0x address or name.sui", "wrong", "to"], to);
  }
  const old = form({ amount: "1", to: "pal.sui", lookup: { name: "old.sui", status: "resolved", address: FRIEND } });
  assert.deepEqual([old.ready, old.waiting], [null, "Looking up pal.sui"], "another name's address is never used");
});

test("counting and sending show on the button, and a failure stays until the form changes", () => {
  const counting = form({ amount: "2", to: FRIEND, count: 3 });
  assert.deepEqual([counting.working, counting.announce], ["Sending in 3", "Sending 2 SUI in 3 seconds. Undo to cancel."]);
  assert.equal(counting.line.address, FRIEND, "the address stays while Undo can still stop it");
  assert.equal(form({ amount: "2", to: FRIEND, count: 1 }).announce, counting.announce, "read out once, not every second");
  assert.equal(form({ amount: "2", to: FRIEND, sending: true }).working, "Sending…");
  assert.deepEqual(form({ amount: "2", to: FRIEND, failure: { message: "The wallet could not sign.", cancelled: false } }).line, { text: "The wallet could not sign.", address: null, err: true });
  assert.deepEqual(form({ amount: "2", to: FRIEND, failure: { message: "Withdrawal cancelled. Nothing was sent.", cancelled: true } }).line, { text: "Withdrawal cancelled. Nothing was sent.", address: null, err: false }, "a cancel is no error");
});

test("the QR leaves the coin mark's middle clear", () => {
  const all = Array.from({ length: 29 }, () => Array.from({ length: 29 }, () => true));
  const { d, size } = qrPath(all);
  assert.equal(size, 29);
  assert.ok(d.startsWith("M0 0h1v1h-1z"));
  assert.ok(!d.includes("M14 14h"));
});

// Astra, 2026-12-31: a coin whose decimals are missing showed its base units as an amount, and could be sent by them.
test("a coin that has no decimals on Sui is sent as a whole, and nothing says how much that is", () => {
  const unknown = { ...AUG, metadataAvailable: false, price: 2 };
  const whole = form({ coin: unknown, details: "none", amount: "1", to: FRIEND });
  assert.deepEqual([whole.untyped, whole.available, whole.usd], [{ amount: "All of it", note: "Exact amount unknown" }, "", ""]);
  assert.deepEqual([whole.verb, whole.line, whole.block], ["Withdraw all AUG", { text: "Send all AUG to", address: FRIEND, err: false }, null]);
  assert.deepEqual([whole.ready?.atoms, whole.ready?.amountText, whole.ready?.usdText], [AUG.atoms, "all AUG", null]);
  assert.deepEqual(reason({ coin: unknown, details: "none" }), ["Enter an address", "to"]);
  assert.equal(form({ coin: { ...unknown, atoms: 0n }, details: "none", to: FRIEND }).block?.reason, "No AUG to send");
});

test("while a coin's decimals are asked, or could not be, nothing is sent", () => {
  const unknown = { ...AUG, metadataAvailable: false };
  for (const details of [undefined, "reading"] as const) {
    const reading = form({ coin: unknown, details, amount: "1", to: FRIEND });
    assert.deepEqual([reading.ready, reading.waiting, reading.untyped?.amount], [null, "Checking AUG", "—"]);
  }
  assert.deepEqual(reason({ coin: unknown, details: "failed", amount: "1", to: FRIEND }), ["AUG’s details didn’t load. Try again", "details"]);
  assert.equal(form({ coin: unknown, details: "failed", to: FRIEND }).ready, null);
});
