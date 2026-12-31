import assert from "node:assert/strict";
import test from "node:test";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { carriedMove, moveAt, shownPrice } from "./shown-price.ts";

const UNITS = { memeDecimals: 6, quoteDecimals: 6 };
const READ: ChartPriceRead = {
  provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 9, timestampMs: 1, observedAt: 1, lagMs: 0 },
  poolKey: "bluefin:0x1", cursor: null, price: "0.002",
};

// Reviewed at eeb7f45fd: a late rate was on screen, but no move was measured at it. This fails if any price or rate the page writes is left out.
test("the price on screen is the close at the page's rate, also while either waits for proof", () => {
  assert.equal(shownPrice(UNITS, { rate: "2" }, READ)?.usd, "0.004");
  assert.equal(shownPrice(UNITS, { rate: "2", late: true } as { rate: string }, READ)?.usd, "0.004");
  assert.equal(shownPrice(UNITS, { rate: "2" }, { ...READ, behindFence: true })?.usd, "0.004");
  assert.equal(shownPrice(UNITS, { rate: null, pending: true }, READ), null, "the page waits for its first rate");
  // Reviewed at 68ae7b459: with SUI chosen before the first rate, the price is there in SUI and its move is not known yet.
  assert.equal(shownPrice(UNITS, { rate: null, pending: false }, READ)?.usd, null, "written in the quote coin");
  assert.equal(shownPrice(null, { rate: "2" }, READ), null);
});

test("a read's own move is taken to the price on screen, and needs both in dollars", () => {
  const at = (rate: string | null) => shownPrice(UNITS, { rate }, READ);
  assert.equal(moveAt(null, 100, "0.004"), 100, "no price on screen");
  assert.equal(moveAt(at("2"), 100, "0.004"), 100);
  // From $0.0039604 to $0.0039, and to $0.0041.
  assert.equal(moveAt(at("1.95"), 100, "0.004"), -152);
  assert.equal(moveAt(at("2.05"), -100, "0.004"), 148);
  assert.equal(moveAt(at(null), 100, "0.004"), null);
  assert.equal(moveAt(at("2"), 100, null), null);
});

// This fails if a move is written up where the price went down, for any opening price that the server's rounded move allows.
test("a carried move never has the wrong sign, and is none where the server's rounding leaves the sign open", () => {
  let dashes = 0;
  let seed = 7;
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  for (let turn = 0; turn < 20_000; turn++) {
    const first = 10 ** (random() * 2 - 1);
    // Half of the prices end within a few basis points of the opening one, where a sign is easily wrong.
    const now = turn % 2 ? 10 ** (random() * 2 - 1) : 1 + (random() - 0.5) / 1_000;
    const exact = (first - 1) * 10_000;
    const sent = turn % 4 < 2 ? Math.round(exact) : Math.trunc(exact);
    const move = carriedMove(sent, now / first);
    const truth = (now - 1) * 10_000;
    if (move === null) { dashes++; assert.ok(Math.abs(truth) < 1.5 * (now / first) + 1); continue; }
    assert.ok(Math.sign(move) === Math.sign(truth) || (move === 0 && Math.abs(truth) <= 2), `${truth} was written as ${move}`);
    assert.ok(Math.abs(move - truth) <= now / first + 1, `${truth} was written as ${move}`);
  }
  assert.ok(dashes > 0);
  // From $1 to $0.30004, sent as −70.00%. At $1.00006 that is +0.01%, which the sent move cannot tell from −0.01%.
  assert.equal(carriedMove(-7_000, 1.00006 / 0.30004), null);
  assert.equal(carriedMove(0, 1.00005), 0, "a quiet coin beside a rate that hardly moved");
  assert.equal(carriedMove(-10_000, 30_000), null, "a price that left nothing to measure from");
  assert.equal(carriedMove(100, null), null);
});
