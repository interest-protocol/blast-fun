import assert from "node:assert/strict";
import test from "node:test";

import { unexpectedChange, type PaySwap } from "./pay-swap.ts";

const ME = "0x" + "a".repeat(64);
const SUI = "0x2::sui::SUI";
const ONE = "0x" + "b".repeat(64) + "::one::ONE";
const USDC = "0x" + "c".repeat(64) + "::usdc::USDC";
const swap: PaySwap = { payType: SUI, payAmount: 5_000_000_000n, quoteType: ONE, fee: null };
const change = (coinType: string, amount: bigint, address = ME) => ({ coinType, address, amount: String(amount) });

test("a SUI → quote swap may spend the amount plus gas and must deliver the quote coin", () => {
  assert.equal(unexpectedChange([change(SUI, -5_003_000_000n), change(ONE, 9_000_000n)], ME, swap), null);
  assert.equal(unexpectedChange([change(SUI, -5_003_000_000n)], ME, swap), "no quote coin arrives");
  assert.match(unexpectedChange([change(SUI, -6_000_000_000n), change(ONE, 9_000_000n)], ME, swap) ?? "", /SUI/);
});

test("paying with USDC may only spend USDC and SUI for gas; any other loss is refused", () => {
  const usdc: PaySwap = { ...swap, payType: USDC, payAmount: 10_000_000n };
  assert.equal(unexpectedChange([change(USDC, -10_000_000n), change(SUI, -3_000_000n), change(ONE, 5n)], ME, usdc), null);
  assert.match(unexpectedChange([change(USDC, -10_000_000n), change(SUI, -500_000_000n), change(ONE, 5n)], ME, usdc) ?? "", /SUI/);
  assert.match(unexpectedChange([change(USDC, -10_000_000n), change("0x3::x::X", -1n), change(ONE, 5n)], ME, usdc) ?? "", /X/);
  // Other addresses' changes (pools, fee recipients) are theirs.
  assert.equal(unexpectedChange([change(USDC, -10_000_000n), change(ONE, 5n), change(ONE, -5n, "0x" + "d".repeat(64))], ME, usdc), null);
});
