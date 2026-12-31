import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { atomsToField, groupedText, parseAtoms, plainText } from "#web/components/social/trade/trade-ticket.ts";
import { ODD_AMOUNTS } from "../../../../test/fixtures/social/odd-amounts.ts";
import { listedCoins, coinPriority } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { compareHoldings } from "./coin-model";
import assert from "node:assert/strict";
import test from "node:test";

import { shortAddress } from "@blast/core/lib/format.ts";

import { ALL_COINS_KEY, coinAmt, coinCount, coinSub, coinsValue, SCREEN_LABEL, coinPriceLine, coinValue, coinView, walletTotal, firstScreen, maxWithdrawAtoms, parseCoinScreen, walletCoinViews, WITHDRAW_HINT, WITHDRAW_HINT_INITIAL, WITHDRAW_OWN_ADDRESS, withdrawCheck, withdrawSwitchReason, type CoinDetails } from "./coin-model";
import { FIXTURE_WALLET_ADDRESS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

/** Social UI-14: the coins sheet's formats and rules, against the live design's sample wallet. */

const [USDC, SUI, KSTL, LUMN] = FIXTURE_COINS as [typeof FIXTURE_COINS[number], typeof FIXTURE_COINS[number], typeof FIXTURE_COINS[number], typeof FIXTURE_COINS[number]];
const A3 = `0x${"a3".repeat(32)}`;
const check = (input: Partial<Parameters<typeof withdrawCheck>[0]>) =>
  withdrawCheck({ coin: USDC, amountText: "", to: "", touched: false, fee: "sponsored", own: FIXTURE_WALLET_ADDRESS, suiAtoms: SUI.atoms, ...input });

test("OAuth navigation restores only recognized screens and discards account data", () => {
  assert.deepEqual(parseCoinScreen({ kind: "trade", key: "usdc", out: "sui", focus: "sui", balance: "900" }), { kind: "trade", key: "usdc", out: "sui", focus: "sui" });
  assert.deepEqual(parseCoinScreen({ kind: "pick", mode: "deposit" }), { kind: "dep" });
  assert.deepEqual(parseCoinScreen({ kind: "dep", key: "usdc" }), { kind: "dep" });
  assert.deepEqual(parseCoinScreen({ kind: "fund" }), { kind: "fund" });
  assert.deepEqual(parseCoinScreen({ kind: "bridge", amount: "5" }), { kind: "bridge" });
  assert.deepEqual(parseCoinScreen({ kind: "pickt", side: "out" }), { kind: "pickt", side: "out" });
  assert.deepEqual(parseCoinScreen({ kind: "all" }), { kind: "all" });
  assert.deepEqual(parseCoinScreen({ kind: "wd", key: "sui" }), { kind: "wd", key: "sui" });
  for (const value of [null, "trade", { kind: "send", key: "sui" }, { kind: "pick", mode: "send" }, { kind: "pickt", side: "sell" }, { kind: "trade", key: "" }, { kind: "trade", key: "usdc", out: 1 }]) assert.equal(parseCoinScreen(value), null);
});

test("the shell opens the address for deposits and a coin picker for withdrawals", () => {
  assert.deepEqual(firstScreen("deposit", null), { kind: "dep" });
  assert.deepEqual(firstScreen("withdraw", null), { kind: "pick", mode: "withdraw" });
  assert.deepEqual(firstScreen("bridge", null), { kind: "bridge" });
  assert.deepEqual(firstScreen("coin", "kstl"), { kind: "coin", key: "kstl" });
  assert.deepEqual(firstScreen("coin", null), { kind: "all" });
  // R3-10: "All coins" has no shell action of its own, so one reserved key opens it (`coin-model.ts`).
  assert.deepEqual(firstScreen("coin", ALL_COINS_KEY), { kind: "all" });
  assert.equal(SCREEN_LABEL.all, "Your coins");
});

test("R3-10: a coin list's sub-line, total and count", () => {
  // The ticker is left off when the name is already the ticker.
  assert.deepEqual(FIXTURE_COINS.map((coin) => coinSub(coin, coin.amount)), ["860", "412.38", "600,000\u00a0KSTL", "100,000\u00a0LUMN"]);
  assert.equal(coinsValue(FIXTURE_COINS), 3660.34);
  // One coin without a fresh price makes the total unknown rather than smaller.
  assert.equal(coinsValue([...FIXTURE_COINS, { value: null }]), null);
  assert.equal(coinsValue([]), 0);
  assert.equal(coinCount(0), "0 coins");
  assert.equal(coinCount(1), "1 coin");
  assert.equal(coinCount(12), "12 coins");
});

test("wallet coins: USDC and SUI by type, a sale coin by its presale; exact amounts; the design's row strings", () => {
  assert.deepEqual(FIXTURE_COINS.map((coin) => [coin.key, coin.round, coinAmt(coin, coin.amount), coinValue(coin)]), [
    ["usdc", true, "860\u00a0USDC", "$860"],
    ["sui", true, "412.38\u00a0SUI", "$1,410"],
    ["kstl", false, "600,000\u00a0KSTL", "$1,260"],
    ["lumn", false, "100,000\u00a0LUMN", "$130"],
  ]);
  const unpriced = coinView({ coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "SUI", decimals: 9, atoms: "1", usd_price: null, value_usd: null, icon_url: null, presale: null });
  assert.equal(coinValue(unpriced), "—");
  assert.equal(unpriced.amount, 1e-9);
  assert.deepEqual(walletCoinViews(null), []);
  assert.deepEqual(walletCoinViews({ address: null, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 0 }), []);
  const unknown = coinView({ coin_type: `0x${"9".repeat(64)}::coin::TOKEN`, symbol: "TOKEN", name: "TOKEN", decimals: null, atoms: "123", usd_price: null, value_usd: null, icon_url: null, presale: null });
  assert.equal(unknown.amount, 123);
  assert.equal(unknown.metadataAvailable, false);
  assert.deepEqual([unknown.name, coinAmt(unknown, unknown.amount), coinSub(unknown, unknown.amount)], ["TOKEN", "—", "TOKEN"], "no amount that would be wrong");
});

// Fails if a real holding under fifty cents reads $0, or a coin priced at zero is given a value.
test("a holding under a dollar reads in cents, and one served as 0.00 with a price is under a cent", () => {
  const held = (usd_price: string, value_usd: string) => coinValue(coinView({ coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "SUI", decimals: 9, atoms: "1000", usd_price, value_usd, icon_url: null, presale: null }));
  assert.deepEqual([held("3.42", "0.40"), held("3.42", "0.00"), held("0", "0.00")], ["$0.40", "<$0.01", "$0"]);
});

// Fails if the wallet's total reads $0 over a coin worth under half a cent, or invents a total the read left unpriced.
test("the wallet total keeps a tiny holding, a true zero and an unpriced read apart", () => {
  assert.equal(walletTotal("0.00", [{ value: Number.MIN_VALUE }]), Number.MIN_VALUE);
  assert.equal(walletTotal("0.00", [{ value: 0 }]), 0);
  assert.equal(walletTotal(null, [{ value: 2 }]), null);
  assert.equal(walletTotal(undefined, [{ value: 0.25 }, { value: 0.5 }]), 0.75);
});

test("R3-33-AC-10: price lines drop the venue — USDC is always $1, SUI its price, a sale coin its multiple; what each says without data", () => {
  assert.deepEqual(coinPriceLine(USDC), { kind: "text", text: "Always worth $1.00" });
  assert.deepEqual(coinPriceLine(SUI), { kind: "text", text: "$3.42" });
  assert.deepEqual(coinPriceLine(SUI, 2.41), { kind: "change", before: "$3.42 · ", strong: "+2.41%", tone: "up", after: " today" });
  // FEATURE-MAP-R3 §14.2: `$0.42 · 4.2× since the presale` — no `· trades on Cetus`.
  assert.deepEqual(coinPriceLine(KSTL), { kind: "change", before: "$0.0021 · ", strong: "4.2×", tone: "up", after: " since the presale" });
  const lumn = coinPriceLine(LUMN);
  assert.equal(lumn.kind === "change" ? lumn.tone : null, "down");
  const presale = (trading: boolean, price: string | null, multiple: string | null) =>
    coinPriceLine(coinView({ coin_type: `0x${"5".repeat(64)}::c::C`, symbol: "C", name: "C", decimals: 9, atoms: "1", usd_price: price, value_usd: null, icon_url: null, presale: { presale_id: "p", venue: "bluefin", trading, multiple } }));
  assert.deepEqual(presale(false, null, null), { kind: "text", text: "Not trading yet" });
  assert.deepEqual(presale(true, null, null), { kind: "text", text: "No price right now" });
  assert.deepEqual(presale(true, "0.5", null), { kind: "text", text: "$0.5000" });
  for (const coin of [USDC, SUI, KSTL, LUMN]) {
    const line = coinPriceLine(coin);
    assert.doesNotMatch(line.kind === "text" ? line.text : `${line.before}${line.strong}${line.after}`, /trades on|Cetus|Bluefin/);
  }
});

test("typed amounts: grouped as typed, parsed to exact atoms or not at all", () => {
  assert.deepEqual(["100000", "1,000.1234567", ".5", "007", "1."].map(groupedText), ["100,000", "1,000.1234567", "0.5", "7", "1."]);
  assert.deepEqual(["100000", "1,000.1234567", ".5", "007", "1."].map(plainText), ["100000", "1000.1234567", ".5", "007", "1."]);
  assert.equal(parseAtoms("100", 6), 100_000_000n);
  assert.equal(parseAtoms("1,000.123456", 6), 1_000_123_456n);
  assert.equal(parseAtoms("0.1234567", 6), null, "more places than the coin has are refused, never cut off");
  assert.equal(parseAtoms("412.38", 9), 412_380_000_000n);
  assert.equal(parseAtoms("1.", 6), null, "the rest is still being typed");
  assert.equal(parseAtoms("0", 6), 0n);
  assert.equal(parseAtoms("99,999,999,999,999,999,999.5", 1), null, "more than Sui can count");
  for (const none of ["", ".", ...ODD_AMOUNTS.map(([text]) => text)]) assert.equal(parseAtoms(none, 6), null, none);
  assert.equal(atomsToField(860_000_000n, 6), "860");
  assert.equal(atomsToField(412_380_000_000n, 9), "412.38");
  assert.equal(atomsToField(1_234_567_891n, 9), "1.234567", "the field rounds down at six places");
});

// Fails if Withdraw sends 5 for "-5", 13 for "1e-3", or an amount cut to the coin's decimals: a transfer can't be undone.
for (const [text, reason] of ODD_AMOUNTS) {
  test(`withdraw refuses ${text}, shown as typed, and says why`, () => {
    assert.equal(groupedText(text), text, "the field keeps it, so what is wrong can be seen");
    const { ready, atoms, amount, refused, label } = check({ amountText: groupedText(text), to: A3, touched: true });
    assert.deepEqual({ ready, atoms, amount, refused, label }, { ready: false, atoms: null, amount: 0, refused: true, label: reason });
  });
}

test("withdraw refuses a part of a coin that has none, and still sends a whole one", () => {
  const whole = { ...KSTL, decimals: 0, atoms: 10n };
  assert.deepEqual([check({ coin: whole, amountText: "1.5", to: A3 }).label, check({ coin: whole, amountText: "1.5", to: A3 }).value], ["Use fewer decimals", "≈ —"]);
  assert.deepEqual([check({ coin: whole, amountText: "2", to: A3 }).ready, check({ coin: whole, amountText: "2", to: A3 }).atoms], [true, 2n]);
});

test("withdraw: the design's button and address lines in order; OA-13 own-address and fee rules", () => {
  assert.deepEqual([check({}).label, check({}).message, check({}).value, check({}).ready], ["Enter an amount", WITHDRAW_HINT_INITIAL, "USDC", false]);
  assert.equal(check({ amountText: "1,000", touched: true }).label, "More than you have");
  assert.equal(check({ amountText: "100", touched: true }).label, "Enter an address");
  const bad = check({ amountText: "100", to: "0x12", touched: true });
  assert.deepEqual([bad.label, bad.message, bad.bad, bad.recipientValid], ["Check the address", "62 characters missing", true, false]);
  for (const [to, message] of [[`0x${"0".repeat(64)}`, "Not a wallet"], ["kai.su", "Enter a full Sui address or a SuiNS name."], ["0xzz", "Not a Sui address"], [A3.slice(2), "Add 0x in front"]] as const) {
    assert.equal(check({ amountText: "100", to, touched: true }).message, message);
  }
  const ok = check({ amountText: "100", to: A3, touched: true });
  assert.deepEqual([ok.label, ok.message, ok.bad, ok.ready, ok.atoms], ["Withdraw 100\u00a0USDC", WITHDRAW_HINT, false, true, 100_000_000n]);
  assert.equal(check({ amountText: "100", to: ` ${A3.toUpperCase().replace("0X", "0x")} `, touched: true }).ready, true, "either case, trimmed");
  const own = check({ amountText: "100", to: FIXTURE_WALLET_ADDRESS, touched: true });
  assert.deepEqual([own.label, own.message, own.ready, own.recipientValid], ["Check the address", WITHDRAW_OWN_ADDRESS, false, true]);
  assert.equal(check({ amountText: "100", to: FIXTURE_WALLET_ADDRESS, own: A3, suiAtoms: 0n }).ready, true);
  // A sale coin shows its dollar value and its symbol.
  const kstl = check({ coin: KSTL, amountText: "1,000", to: A3, touched: true });
  assert.deepEqual([kstl.value, kstl.label], ["≈ $2.10", "Withdraw 1,000\u00a0KSTL"]);
  // A wallet that pays its own fee needs a little SUI, and keeps some back from a SUI withdrawal.
  assert.equal(check({ coin: KSTL, amountText: "100", to: A3, fee: "wallet", suiAtoms: 1_000_000n }).label, "Add SUI for the network fee");
  assert.equal(maxWithdrawAtoms(SUI, "sponsored"), SUI.atoms);
  assert.equal(maxWithdrawAtoms(SUI, "wallet"), SUI.atoms - 20_000_000n);
  assert.equal(maxWithdrawAtoms(USDC, "wallet"), USDC.atoms);
  assert.equal(check({ coin: SUI, amountText: "412.38", to: A3, fee: "wallet" }).label, "More than you have");
});

test("only native USDC withdraws without SUI, with a 0.01 USDC minimum", () => {
  for (const fee of ["wallet", "sponsored"] as const) {
    for (const amountText of ["0.01", "100", "860"]) {
      assert.equal(check({ amountText, to: A3, fee, suiAtoms: 0n }).ready, true);
    }
    const small = check({ amountText: "0.009999", to: A3, fee, suiAtoms: 0n });
    assert.equal(small.ready, false);
    assert.equal(small.label, "Minimum withdrawal is 0.01 USDC");
    assert.equal(check({ amountText: "0", to: A3, fee, suiAtoms: 0n }).label, "Enter an amount");
  }
  const spoof = { ...USDC, coinType: KSTL.coinType };
  for (const coin of [SUI, KSTL, spoof]) {
    assert.equal(check({ coin, amountText: "1", to: A3, fee: "wallet", suiAtoms: 0n }).ready, false);
  }
});

test("the toast uses a short address", () => {
  assert.equal(shortAddress(A3), "0xa3a3…a3a3");
  assert.equal(USDC.coinType, USDC_COIN_TYPE);
});


test("coin lists sort all holdings by USD value regardless of preferred identity", () => {
  const preferred = ["SUI", "USDC", "BUCK"].map((symbol, index) => ({
    ...SUI, coinType: listedCoins().find(coin => coin.symbol === symbol)!.coinType,
    symbol, value: index === 0 ? null : index,
  }));
  const richCore = { ...SUI, coinType: listedType("BROOK"), symbol: "BROOK", value: 999999 };
  const copycat = { ...KSTL, symbol: "SUI", value: 1000000 };
  assert.deepEqual([copycat, richCore, ...preferred.toReversed()].sort(compareHoldings).map(coin => coin.coinType), [copycat, richCore, preferred[2]!, preferred[1]!, preferred[0]!].map(coin => coin.coinType));
  assert.equal(coinPriority("0x2::sui::SUI"), 0);
  assert.ok(coinPriority("0x2::sui::sui") > coinPriority(richCore.coinType));
});

test("equal USD values use preferred identity, then core status, then coin type", () => {
  const identities = ["SUI", "USDC", "BUCK", "BROOK"].map(symbol => ({ ...SUI, coinType: listedCoins().find(coin => coin.symbol === symbol)!.coinType }));
  const other = [{ ...SUI, coinType: "0x0::coin::A" }, { ...SUI, coinType: "0x0::coin::B" }];
  for (const value of [10, 0, null]) {
    const expected = [...identities, ...other].map(coin => ({ ...coin, value }));
    assert.deepEqual(expected.toReversed().sort(compareHoldings), expected);
  }
});

test("held ecosystem coins retain their verified units when indexed decimals are unavailable", () => {
  for (const canonical of listedCoins()) {
    const coin = coinView({ coin_type: canonical.coinType, symbol: canonical.symbol, name: canonical.symbol, decimals: null, atoms: (10n ** BigInt(canonical.decimals)).toString(), usd_price: null, value_usd: null, icon_url: null, presale: null });
    assert.equal(coin.metadataAvailable, true);
    assert.equal(coin.amount, 1);
    assert.equal(coin.name, canonical.name);
  }
});

test("a curated coin shows its curated symbol with its curated name", () => {
  const vault = coinView({ coin_type: listedType("vaultBTC"), symbol: "vBTC", name: "BTC", decimals: 8, atoms: "100000000", usd_price: null, value_usd: null, icon_url: null, presale: null });
  assert.deepEqual([vault.symbol, vault.name], ["vaultBTC", "Vault BTC"]);
});

test("the account switch says what is wrong with this wallet: short of the coin, or already the receiver", () => {
  assert.equal(withdrawSwitchReason(USDC, USDC.atoms + 1n), "Not enough USDC");
  assert.equal(withdrawSwitchReason(USDC, USDC.atoms), "That’s this wallet");
});

// Astra, 2026-12-31: a coin whose decimals are missing showed its base units as an amount, and could be sent by them.
test("a coin without decimals is sent as a whole once Sui says it has none, and not before", () => {
  const coin = { ...KSTL, metadataAvailable: false };
  const answer = (details: CoinDetails | undefined, held = coin, to = A3) => {
    const { ready, label, atoms } = check({ coin: held, details, amountText: "1", to });
    return [ready, label, atoms];
  };
  assert.deepEqual(answer("none"), [true, "Withdraw all KSTL", KSTL.atoms]);
  assert.deepEqual(answer("none", coin, ""), [false, "Enter an address", KSTL.atoms]);
  assert.deepEqual(answer("none", { ...coin, atoms: 0n }), [false, "No KSTL to send", 0n]);
  assert.deepEqual(answer("failed"), [false, "KSTL’s details didn’t load. Try again", null]);
  for (const details of [undefined, "reading"] as const) assert.deepEqual(answer(details), [false, "Checking KSTL", null]);
});
