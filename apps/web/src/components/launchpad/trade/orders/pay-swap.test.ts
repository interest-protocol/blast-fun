import assert from "node:assert/strict";
import test from "node:test";

import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { leastReceived, swapIntoQuote, unexpectedChange, type PaySwap } from "./pay-swap.ts";

const ME = "0x" + "a".repeat(64);
const SUI = "0x2::sui::SUI";
const ONE = "0x" + "b".repeat(64) + "::one::ONE";
const USDC = "0x" + "c".repeat(64) + "::usdc::USDC";
const swap: PaySwap = { payType: SUI, payAmount: 5_000_000_000n, quoteType: ONE, fee: null, covers: () => true };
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

test("the order is judged on the least the swap allows, never on a quote or a run that may improve", async (t) => {
  // Quoted 5.04 with 1% slippage, so it may land at 4.9896: under $5, whatever a simulation shows.
  const quoted = { coinOut: { amount: 5_040_000n } };
  assert.equal(leastReceived(quoted, USDC, 50_000_000n), 4_989_600n);
  assert.equal(leastReceived({ coinOut: { amount: 10_000_000_000n } }, SUI, 50_000_000n), 9_850_000_000n, "SUI also pays all the gas the swap may spend");
  assert.throws(() => leastReceived({}, USDC, 0n), /could not be read/);
  // Astra, 2026-12-23: 9.14 SUI quoted covers a $5 order at the usual gas, and not at this swap's 0.05 SUI.
  const txKind = toBase64(await new Transaction().build({ onlyTransactionKind: true }));
  t.mock.method(globalThis, "fetch", async () => Response.json({ coinOut: { amount: "9140000000n" }, txKind }));
  t.mock.method(Transaction.prototype, "build", async function (this: Transaction) {
    this.setGasBudget(50_000_000);
    return new Uint8Array([1]);
  });
  const asked: bigint[] = [];
  const never = async () => assert.fail("nothing may be signed");
  const signer: LaunchpadSigner = { kind: "wallet", label: "Test", address: ME, chain: "sui:mainnet", signTransaction: never };
  await assert.rejects(swapIntoQuote(signer, { ...swap, payType: USDC, quoteType: SUI, covers: (received) => { asked.push(received); return false; } }), /too little for this order. Nothing was sent/);
  assert.deepEqual(asked, [8_998_600_000n], "9.14 less 1% and less the whole gas budget");
});
