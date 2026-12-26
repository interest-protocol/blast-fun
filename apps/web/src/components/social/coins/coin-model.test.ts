import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { atomsToField, fmtLive, parseAtoms } from "#web/components/social/trade/trade-ticket.ts";
import { listedCoins, coinPriority } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { compareHoldings } from "./coin-model";
import assert from "node:assert/strict";
import test from "node:test";

import { shortAddress } from "@blast/core/lib/format.ts";
import { dollarsText } from "@blast/core/web/format.ts";

import { coinQuantity, coinView, walletTotal, maxWithdrawAtoms, parseCoinScreen, walletCoinViews } from "./coin-model";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

/** Social UI-14: the coins sheet's formats and rules, against the live design's sample wallet. */

const [USDC, SUI, KSTL] = FIXTURE_COINS as [typeof FIXTURE_COINS[number], typeof FIXTURE_COINS[number], typeof FIXTURE_COINS[number]];
const dollars = ({ value }: Readonly<{ value: number | null }>) => value === null ? null : dollarsText(value);
const A3 = `0x${"a3".repeat(32)}`;

test("OAuth navigation restores only recognized screens and discards account data", () => {
  assert.deepEqual(parseCoinScreen({ kind: "trade", key: "usdc", out: "sui", focus: "sui", balance: "900" }), { kind: "trade", key: "usdc", out: "sui", focus: "sui" });
  assert.deepEqual(parseCoinScreen({ kind: "dep", key: "usdc" }), { kind: "dep" });
  assert.deepEqual(parseCoinScreen({ kind: "pickt", side: "out" }), { kind: "pickt", side: "out" });
  // A screen this sheet no longer has, saved by a page from before, opens nothing.
  for (const value of [null, "trade", { kind: "wd", key: "sui" }, { kind: "pick", mode: "withdraw" }, { kind: "fund" }, { kind: "pickt", side: "sell" }, { kind: "trade", key: "" }, { kind: "trade", key: "usdc", out: 1 }]) assert.equal(parseCoinScreen(value), null);
});

test("wallet coins: USDC and SUI by type, a sale coin by its presale; exact amounts and their dollars", () => {
  assert.deepEqual(FIXTURE_COINS.map((coin) => [coin.key, coin.round, coinQuantity(coin.amount), dollars(coin)]), [
    ["usdc", true, "860", "$860"],
    ["sui", true, "412.38", "$1,410"],
    ["kstl", false, "600,000", "$1,260"],
    ["lumn", false, "100,000", "$130"],
  ]);
  const unpriced = coinView({ coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "SUI", decimals: 9, atoms: "1", usd_price: null, value_usd: null, icon_url: null, presale: null });
  assert.equal(unpriced.value, null);
  assert.equal(unpriced.amount, 1e-9);
  assert.deepEqual(walletCoinViews(null), []);
  assert.deepEqual(walletCoinViews({ address: null, signer: "privy", fee: "sponsored", coins: null, as_of_ms: 0 }), []);
  const unknown = coinView({ coin_type: `0x${"9".repeat(64)}::coin::TOKEN`, symbol: "TOKEN", name: "TOKEN", decimals: null, atoms: "123", usd_price: null, value_usd: null, icon_url: null, presale: null });
  assert.equal(unknown.amount, 123);
  assert.equal(unknown.metadataAvailable, false);
  assert.equal(unknown.name, "TOKEN (base units)");
});

// Fails if a real holding under fifty cents reads $0, or a coin priced at zero is given a value.
test("a holding under a dollar reads in cents, and one served as 0.00 with a price is under a cent", () => {
  const held = (usd_price: string, value_usd: string) => dollars(coinView({ coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "SUI", decimals: 9, atoms: "1000", usd_price, value_usd, icon_url: null, presale: null }));
  assert.deepEqual([held("3.42", "0.40"), held("3.42", "0.00"), held("0", "0.00")], ["$0.40", "<$0.01", "$0"]);
});

// Fails if the wallet's total reads $0 over a coin worth under half a cent, or invents a total the read left unpriced.
test("the wallet total keeps a tiny holding, a true zero and an unpriced read apart", () => {
  assert.equal(walletTotal("0.00", [{ value: Number.MIN_VALUE }]), Number.MIN_VALUE);
  assert.equal(walletTotal("0.00", [{ value: 0 }]), 0);
  assert.equal(walletTotal(null, [{ value: 2 }]), null);
  assert.equal(walletTotal(undefined, [{ value: 0.25 }, { value: 0.5 }]), 0.75);
});

test("typed amounts: grouped as typed, at most six places, parsed to exact atoms", () => {
  assert.equal(fmtLive("100000"), "100,000");
  assert.equal(fmtLive("1,000.1234567"), "1,000.123456");
  assert.equal(fmtLive(".5"), "0.5");
  assert.equal(fmtLive("12abc"), "12");
  assert.equal(fmtLive("1.5", 0), "1");
  assert.equal(parseAtoms("100", 6), 100_000_000n);
  assert.equal(parseAtoms("1,000.123456", 6), 1_000_123_456n);
  assert.equal(parseAtoms("0.1234567", 6), 123_456n, "extra places are dropped, never rounded up");
  assert.equal(parseAtoms("412.38", 9), 412_380_000_000n);
  assert.equal(parseAtoms("", 6), null);
  assert.equal(parseAtoms(".", 6), null);
  assert.equal(parseAtoms("1e5", 6), null);
  assert.equal(atomsToField(860_000_000n, 6), "860");
  assert.equal(atomsToField(412_380_000_000n, 9), "412.38");
  assert.equal(atomsToField(1_234_567_891n, 9), "1.234567", "the field rounds down at six places");
});

test("a wallet that pays its own fee keeps some SUI back from the most it can send", () => {
  assert.equal(maxWithdrawAtoms(SUI, "sponsored"), SUI.atoms);
  assert.equal(maxWithdrawAtoms(SUI, "wallet"), SUI.atoms - 20_000_000n);
  assert.equal(maxWithdrawAtoms(USDC, "wallet"), USDC.atoms);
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
