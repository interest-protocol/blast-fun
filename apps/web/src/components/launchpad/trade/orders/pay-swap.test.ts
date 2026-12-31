import assert from "node:assert/strict";
import test from "node:test";

import { GrpcCoreClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { leastReceived, PaySwapLessError, PaySwapShortError, roomBps, swapIntoQuote, unexpectedChange, type PaySwap } from "./pay-swap.ts";

const ME = "0x" + "a".repeat(64);
const SUI = "0x2::sui::SUI";
const ONE = "0x" + "b".repeat(64) + "::one::ONE";
const USDC = "0x" + "c".repeat(64) + "::usdc::USDC";
const swap: PaySwap = { payType: SUI, payAmount: 5_000_000_000n, quoteType: ONE, fee: null, agreed: 1n, covers: () => true, fits: () => true, checkPrice: async () => undefined, beforeSend: async () => undefined, sent: (_, send) => send() };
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

const txKind = toBase64(await new Transaction().build({ onlyTransactionKind: true }));

/** A swap whose quote is `quoted` and whose gas is budgeted at 0.05 SUI, for a wallet that must not be asked to sign. */
function neverSigned(t: test.TestContext, quoted: bigint | undefined, brings: bigint) {
  t.mock.method(globalThis, "fetch", async () => Response.json({ coinOut: { amount: quoted === undefined ? undefined : `${quoted}n` }, txKind }));
  t.mock.method(Transaction.prototype, "build", async function (this: Transaction) {
    this.setGasBudget(50_000_000);
    return new Uint8Array([1]);
  });
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", async () => ({ $kind: "Transaction", Transaction: { balanceChanges: [change(SUI, brings)] } }));
  const signer: LaunchpadSigner = { kind: "wallet", label: "Test", address: ME, chain: "sui:mainnet", signTransaction: async () => assert.fail("nothing may be signed") };
  return (over: Partial<PaySwap>) => swapIntoQuote(signer, { ...swap, payType: USDC, quoteType: SUI, ...over });
}

test("the order is judged on the least the swap allows, never on a quote or a run that may improve", async (t) => {
  // Quoted 5.04 with 1% slippage, so it may land at 4.9896: under $5, whatever a simulation shows.
  assert.equal(leastReceived(5_040_000n, USDC, 50_000_000n), 4_989_600n);
  assert.equal(leastReceived(10_000_000_000n, SUI, 50_000_000n), 9_850_000_000n, "SUI also pays all the gas the swap may spend");
  // Astra, 2026-12-23: 9.14 SUI quoted covers a $5 order at the usual gas, and not at this swap's 0.05 SUI.
  const place = neverSigned(t, 9_140_000_000n, 9_137_000_000n);
  const asked: bigint[] = [];
  await assert.rejects(place({ covers: (received) => { asked.push(received); return false; } }), (error) => {
    assert.ok(error instanceof PaySwapShortError);
    assert.match(error.message, /too little for this order. Nothing was sent/);
    assert.equal(error.leastFor(2n * swap.payAmount), 18_047_200_000n, "twice the pay brings twice the quote, and the gas is paid once");
    return true;
  });
  assert.deepEqual(asked, [8_998_600_000n], "9.14 less 1% and less the whole gas budget");
});

test("a swap that may bring more than the order can hold is refused before it is signed", async (t) => {
  const most = (limit: bigint) => ({ fits: (received: bigint) => received <= limit });
  // Astra, 2026-12-23: only the least was checked, so the coin was spent before the order was found too large.
  await assert.rejects(neverSigned(t, 9_140_000_000n, 9_000_000_000n)(most(9_100_000_000n)), /more than one order can hold. Nothing was sent/, "the quote");
  await assert.rejects(neverSigned(t, 9_140_000_000n, 9_200_000_000n)(most(9_150_000_000n)), /more than one order can hold/, "a run better than its quote");
  await assert.rejects(neverSigned(t, undefined, 1n)({}), /could not be read/);
});

test("the transaction itself never brings less than was agreed, and asks again when the price left it no room", async (t) => {
  // Astra, 2026-12-31: agreed at least 99, quoted 99, and 1% more off it allowed 98.01.
  const least = (quoted: bigint, agreed: bigint) => leastReceived(quoted, USDC, 0n, roomBps(quoted, agreed)!);
  for (const [quoted, slippage] of [[101_000_000n, 100], [100_000_000n, 100], [99_500_000n, 50], [99_250_000n, 25]] as const) {
    assert.equal(roomBps(quoted, 99_000_000n), slippage, String(quoted));
    assert.ok(least(quoted, 99_000_000n) >= 99_000_000n, String(quoted));
  }
  for (const quoted of [99_200_000n, 99_000_000n, 60_000_000n, 0n]) assert.equal(roomBps(quoted, 99_000_000n), null, String(quoted));
  assert.equal(roomBps(99_000_000n, undefined), null, "a form that could show no figure has to ask");

  const place = neverSigned(t, 9_140_000_000n, 9_090_000_000n);
  const slippages: number[] = [];
  const answer = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("transactions/trade")) slippages.push(JSON.parse(String(init.body)).slippage);
    return answer(url, init);
  });
  const checked = { checkPrice: async () => { throw new Error("agreed"); } };
  await assert.rejects(place({ ...checked, agreed: 9_100_000_000n }), /agreed/, "0.43% below its quote is still what was agreed");
  await assert.rejects(place({ ...checked, agreed: 9_139_000_000n }), (error) => error instanceof PaySwapLessError && error.brings === 9_140_000_000n);
  assert.deepEqual(slippages, [0.0043, 0.01]);
});
