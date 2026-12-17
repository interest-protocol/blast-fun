import assert from "node:assert/strict";
import test from "node:test";

import { burnedAtoms, graduationBurnAtoms, sellBurn, supplyShare } from "./sell-burn.ts";

test("a sell burn reads as set and stops once the curve takes no more sells", () => {
  assert.equal(sellBurn(null), null);
  assert.equal(sellBurn({ sellBurnBps: 0n, lifecycle: "Live" }), null);
  assert.deepEqual(sellBurn({ sellBurnBps: 50n, lifecycle: "Live" }), { bps: 50n, rate: "0.5%", active: true });
  assert.equal(sellBurn({ sellBurnBps: 1000n, lifecycle: "MigrationReady" })?.active, false);
  assert.deepEqual(sellBurn({ sellBurnBps: 1000n, lifecycle: "Migrated" }), { bps: 1000n, rate: "10%", active: false });
});

test("burned supply leaves out the pending sell burn, which graduation burns with the unsold reserve", () => {
  assert.equal(burnedAtoms(1_000n, null), null);
  // 50 burned from the currency, 20 at 0x0; the 30 pending are not burned yet.
  assert.equal(burnedAtoms(1_000n, { currencySupply: 950n, balance0x0: 20n }), 70n);
  const curve = { memeReserve: 800n, virtualQuote: 100n, quoteReserve: 0n, graduationTarget: 300n, pendingBurnTotal: 30n };
  // With no trades yet the reserve at the target is the SDK's terminalCurveMeme: 800 * 100 / 400 = 200.
  assert.equal(graduationBurnAtoms(curve), 230n);
  // Rounded up, as terminalCurveMeme is: 700 * 150 / 400 = 262.5.
  assert.equal(graduationBurnAtoms({ ...curve, memeReserve: 700n, quoteReserve: 50n }), 293n);
  assert.equal(graduationBurnAtoms({ ...curve, memeReserve: null }), null);
});

test("a share of supply never rounds a real burn to zero", () => {
  assert.equal(supplyShare(250n, 1_000n), "25%");
  assert.equal(supplyShare(1n, 1_000_000n), "<0.01%");
  assert.equal(supplyShare(0n, 1_000n), "0%");
});
