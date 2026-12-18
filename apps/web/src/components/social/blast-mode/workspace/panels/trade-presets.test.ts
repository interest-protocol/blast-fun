import { SELL_PRESETS, selectedSellPreset, sellPresetAmount, tokenAmountAtoms } from "#web/components/social/trade/trade-ticket.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { amountInAtoms, type TradeFacts } from "./trade-model";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { exactDecimal } from "@blast/core/web/exact-amount.ts";
import { SUI_FEE_RESERVE_ATOMS, walletCoinViews } from "#web/components/social/coins/coin-model.ts";
import { counterDefault } from "./CoinCounterPicker";
import { DEFAULT_TRADE_PRESETS, readTradePresets, isTradePresetSelected, tradePresetDraft, validateTradePresets } from "./trade-presets";

const facts: TradeFacts = { signedIn: true, symbol: "TEST", coinType: "0x2::test::TEST", decimals: 9, price: null, usdc: 1_000_000_000n, usdcDecimals: 6, held: 1234567890123456789n, heldHint: true };

test("preset preferences reject corrupt, incomplete, zero, negative, nonfinite and out-of-range values", () => {
  assert.equal(readTradePresets("broken"), DEFAULT_TRADE_PRESETS);
  for (const value of [null, {}, { buy: ["1"], sell: ["25", "50", "75", "100"] }, ...["0", "-1", "Infinity", "1e3", "1.234", "100.01"].map(value => ({ ...DEFAULT_TRADE_PRESETS, sell: [value, "50", "75", "100"] }))]) {
    assert.equal(validateTradePresets(value), false);
    assert.equal(readTradePresets(JSON.stringify(value)), DEFAULT_TRADE_PRESETS);
  }
  const custom = { buy: ["10.25", "20", "30", "max"], sell: ["0.01", "12.34", "80", "100"] };
  assert.deepEqual(readTradePresets(JSON.stringify(custom)), custom);
});

test("custom percentages floor exact wallet atoms and never depend on price or floating-point balances", () => {
  for (const [value, bps] of [["0.01", 1n], ["0.1", 10n], ["12.3", 1230n], ["12.34", 1234n], ["75", 7500n], ["100", 10000n]] as const) {
    const draft = tradePresetDraft("sell", value, facts)!;
    assert.equal(amountInAtoms(draft, facts), facts.held! * bps / 10000n);
    assert.equal(draft.unit, "token");
  }
  assert.equal(tradePresetDraft("sell", "75", { ...facts, held: null }), null);
  assert.equal(tradePresetDraft("sell", "75", { ...facts, held: 0n }), null);
  assert.equal(tradePresetDraft("sell", "75", { ...facts, decimals: null }), null);
  assert.equal(amountInAtoms(tradePresetDraft("sell", "0.01", { ...facts, held: 1n })!, facts), 0n);
  assert.equal(amountInAtoms(tradePresetDraft("buy", "10.25", facts)!, facts), 10250000n);
  assert.equal(amountInAtoms(tradePresetDraft("buy", "max", facts)!, facts), facts.usdc);
});

test("every sell percentage retains selected atoms when balances change and clears stale selection feedback", () => {
  for (const percent of ["25", "50", "75", "100", "12.34"]) {
    const draft = tradePresetDraft("sell", percent, facts)!;
    const changed = { ...facts, held: facts.held! * 2n };
    assert.equal(amountInAtoms(draft, changed), amountInAtoms(draft, facts));
    assert.equal(isTradePresetSelected(draft, percent, facts), true);
    assert.equal(isTradePresetSelected(draft, percent, changed), false);
  }
});

test("both tickets use exact 25/50/75/Max amounts, including dust, and Max follows the live balance", () => {
  assert.deepEqual(DEFAULT_TRADE_PRESETS.sell, ["25", "50", "75", "max"]);
  for (const held of [1n, 3n, 101n, 1234567890123456789n]) {
    const coin = { atoms: held, decimals: 9 };
    const wallet = { ...facts, held, price: { n: 999999999n, scale: 3 } };
    for (const [value] of SELL_PRESETS) {
      const amount = sellPresetAmount(value, coin);
      const draft = tradePresetDraft("sell", value, wallet)!;
      const expected = value === "max" ? held : held * BigInt(value) / 100n;
      assert.equal(tokenAmountAtoms(amount, coin), expected);
      assert.equal(amountInAtoms(draft, wallet), expected);
      assert.equal(amountInAtoms(draft, { ...wallet, price: { n: 1n, scale: 9 } }), expected);
      assert.equal(selectedSellPreset(amount, coin), value === "max" || expected > 0n ? value : null);
      if (value === "max") {
        const updated = { ...wallet, held: held + 7n };
        assert.equal(tokenAmountAtoms(amount, { ...coin, atoms: updated.held }), updated.held);
        assert.equal(amountInAtoms(draft, updated), updated.held);
        assert.equal(isTradePresetSelected(draft, "max", updated), true);
      }
    }
  }
});

test("Max with SUI as the pay coin keeps the gas reserve; another pay coin spends all of it", () => {
  const sui = { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9, balance: 3_000_000_000n, price: exactDecimal("2.5") };
  const max = tradePresetDraft("buy", "max", { ...facts, counter: sui })!;
  assert.equal(amountInAtoms(max, { ...facts, counter: sui }), 3_000_000_000n - SUI_FEE_RESERVE_ATOMS);
  assert.equal(amountInAtoms(max, { ...facts, counter: { ...sui, balance: SUI_FEE_RESERVE_ATOMS } }), 0n, "SUI at the reserve has nothing to pay with");
  const usdc = { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6, balance: 5_000_000n, price: exactDecimal("1") };
  assert.equal(amountInAtoms(tradePresetDraft("buy", "max", { ...facts, counter: usdc })!, { ...facts, counter: usdc }), 5_000_000n);
});

test("Blast mode's pay coin defaults to SUI, then USDC, then the largest priced balance, never the traded coin", () => {
  const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
  const row = (coin_type: string, symbol: string, decimals: number, atoms: string, usd_price: string | null) => ({
    coin_type, symbol, name: symbol, decimals, atoms, usd_price, icon_url: null, presale: null,
    value_usd: usd_price === null ? null : (Number(atoms) / 10 ** decimals * Number(usd_price)).toFixed(2),
  });
  const wallet = (...coins: ReturnType<typeof row>[]) => ({ coins, as_of_ms: 0 }) as unknown as Parameters<typeof counterDefault>[1];
  const all = wallet(row(USDC_COIN_TYPE, "USDC", 6, "50000000", "1"), row(SUI_COIN_TYPE, "SUI", 9, "4000000000", "2.5"), row(DEEP, "DEEP", 6, "900000000", "0.2"));
  assert.equal(walletCoinViews(all).length, 3);
  assert.equal(counterDefault("buy", all, facts.coinType!).symbol, "SUI");
  assert.equal(counterDefault("buy", all, SUI_COIN_TYPE).symbol, "USDC", "never the traded coin");
  const lowSui = wallet(row(SUI_COIN_TYPE, "SUI", 9, String(SUI_FEE_RESERVE_ATOMS), "2.5"), row(DEEP, "DEEP", 6, "900000000", "0.2"));
  assert.equal(counterDefault("buy", lowSui, facts.coinType!).symbol, "DEEP", "SUI at its reserve is skipped");
  assert.equal(counterDefault("buy", null, facts.coinType!).symbol, "USDC", "before the wallet is read, as before");
  assert.equal(counterDefault("buy", null, USDC_COIN_TYPE).symbol, "SUI");
  assert.equal(counterDefault("sell", all, facts.coinType!).symbol, "USDC", "a sell still receives the first base coin");
});
