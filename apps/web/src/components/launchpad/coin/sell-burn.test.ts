import assert from "node:assert/strict";
import test from "node:test";

import { burnedAtoms, sellBurn, supplyShare } from "./sell-burn.ts";

test("a sell burn reads as set and stops burning at graduation", () => {
  assert.equal(sellBurn(null), null);
  assert.equal(sellBurn({ sellBurnBps: 0n, lifecycle: "Live" }), null);
  assert.deepEqual(sellBurn({ sellBurnBps: 50n, lifecycle: "Live" }), { bps: 50n, rate: "0.5%", active: true });
  assert.equal(sellBurn({ sellBurnBps: 1000n, lifecycle: "MigrationReady" })?.active, false);
  assert.deepEqual(sellBurn({ sellBurnBps: 1000n, lifecycle: "Migrated" }), { bps: 1000n, rate: "10%", active: false });
});

test("burned supply and its share never round a real burn to zero", () => {
  assert.equal(burnedAtoms(1_000n, null), null);
  assert.equal(burnedAtoms(1_000n, 1_000n), 0n);
  assert.equal(burnedAtoms(1_000n, 750n), 250n);
  assert.equal(supplyShare(250n, 1_000n), "25%");
  assert.equal(supplyShare(1n, 1_000_000n), "<0.01%");
  assert.equal(supplyShare(0n, 1_000n), "0%");
});
