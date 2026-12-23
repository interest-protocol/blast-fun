import assert from "node:assert/strict";
import test from "node:test";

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
  assert.equal(leastReceived(quoted, USDC), 4_989_600n);
  assert.equal(leastReceived({ coinOut: { amount: 10_000_000_000n } }, SUI), 9_870_000_000n, "SUI also pays the swap's own network fee");
  assert.throws(() => leastReceived({}, USDC), /could not be read/);
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ coinOut: { amount: "5040000n" } }));
  });
  const never = async () => assert.fail("nothing may be signed");
  const signer: LaunchpadSigner = { kind: "wallet", label: "Test", address: ME, chain: "sui:mainnet", signTransaction: never };
  await assert.rejects(swapIntoQuote(signer, { ...swap, quoteType: USDC, covers: (received) => received >= 5_000_000n }), /too little for this order. Nothing was sent/);
  assert.equal(asked.length, 1, "it stops at the quote");
});
