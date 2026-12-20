import assert from "node:assert/strict";
import test from "node:test";
import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { LAUNCH_DEAD_ADDRESS } from "@blast/core/modules/social/launch/model.ts";

import { coinChecks, dockVerdict, levelReason, shownVerdict } from "./coin-risk.ts";
import { curveRisk, shapeCheck } from "./curve-risk.ts";

const unit = 1_000_000_000n;
const atomicSupply = unit * unit;
const plan = {
  curveMemeBps: 8_194n, lpMemeBps: 1_556n, protocolMemeBps: 250n, lpQuoteBps: 9_850n, protocolQuoteBps: 150n, recipients: [],
};
const input = {
  plan, virtual: 600n * unit, target: 1700n * unit, raised: 1n, launcher: null, amount: String, quote: "SUI",
  burns: { sell: null, supply: atomicSupply, burned: null, toBurn: null }, memeDecimals: 9, quoteDecimals: 9,
  economics: deriveLaunchEconomics({ atomicSupply, allocationPlan: plan, virtualQuote: 600n * unit, graduationTarget: 1700n * unit }),
};

test("a default curve with no buyers or one atom raised is neutral", () => {
  for (const raised of [0n, 1n]) {
    const curve = curveRisk({ ...input, raised });
    assert.equal(curve.warning, undefined);
    assert.equal(curve.facts.some(f => f.label === "Virtual ÷ raised"), raised > 0n);
    assert.equal(coinChecks({ curve })?.worst, undefined);
  }
});

test("shape grades use the target, at exact boundaries, on either side", () => {
  for (const [multiple, state] of [[2n, "watch"], [5n, "risk"], [20n, "extreme"]] as const) {
    assert.equal(shapeCheck(6n * multiple, 17n)?.state, state);
    assert.equal(shapeCheck(6n, 17n * multiple)?.state, state);
    assert.notEqual(shapeCheck(6n * multiple - 1n, 17n)?.state, state);
  }
  assert.equal(shapeCheck(1n, 0n), null);
  assert.equal(shapeCheck(0n, 1n), null);
});

function recipient(destination: string, memeBps: bigint) {
  return { recipient: { destination, vestingTerms: null }, memeBps, quoteBps: 0n };
}

test("a large virtual reserve keeps Extreme visible even without holders or a map", () => {
  const virtual = 1_899_999n * unit;
  const target = 1000n * unit;
  const allocationPlan = { ...plan, curveMemeBps: 2500n, lpMemeBps: 1000n, recipients: [
    recipient("0x" + "1".repeat(64), 1000n), recipient(LAUNCH_DEAD_ADDRESS, 5250n),
  ] };
  const economics = deriveLaunchEconomics({ atomicSupply, allocationPlan, virtualQuote: virtual, graduationTarget: target });
  const curve = curveRisk({ ...input, plan: allocationPlan, economics, virtual, target, raised: 144137020008n,
    burns: { ...input.burns, sell: { bps: 200n, rate: "2%", active: true }, toBurn: economics.terminalCurveMeme },
  });
  const checks = coinChecks({ curve, unread: true });
  for (const linked of [undefined, "failed", "loading", "none", "ok"] as const) {
    assert.equal(shownVerdict(checks, linked), "extreme");
    assert.equal(dockVerdict(checks, linked), "extreme");
  }
  assert.match(levelReason(checks, "extreme")!, /virtual liquidity 5,383/);
  const values = Object.fromEntries(curve.facts.map(f => [f.label, f.value]));
  assert.equal(values["Est. pool vs curve"], "−99.87%");
  assert.equal(values["Raise to pool"], "98.5%");
  assert.equal(values["Sell burn"], "2%");
  assert.equal(values["Est. grad. burn"], "24.98%");
  assert.equal(values["To one wallet"], "10%");
  assert.equal(values["All recipients"], undefined);
  assert.equal(curve.allocations.at(-1)?.name, "0xdead");
  assert.match(curve.prices!.open, /^0\.00000985/);
});

test("split destinations combine and payout and pool warnings do not need a shape anomaly", () => {
  const split = { ...plan, recipients: [recipient("0x001", 600n), recipient("0x1", 401n)] };
  assert.equal(curveRisk({ ...input, plan: split }).warning?.state, "risk");
  for (const [lpQuoteBps, level] of [[8999n, "watch"], [7499n, "risk"], [4999n, "extreme"]] as const) {
    assert.equal(curveRisk({ ...input, plan: { ...plan, lpQuoteBps } }).warning?.state, level);
  }
});

test("missing launch data cannot earn a Low label or hide a known issue", () => {
  const curve = curveRisk({ ...input, plan: null, economics: null, virtual: null, target: null });
  const checks = coinChecks({ curve, largest: { text: "1%", value: 100, say: "1%" } });
  assert.equal(shownVerdict(checks, "ok"), null);
  assert.equal(curveRisk({ ...input, plan: null, economics: null, virtual: 123456n * unit }).warning?.state, "extreme");
});

test("the launch object alone exposes a deep pool discount even at default virtual liquidity", () => {
  const allocation = { ...plan, curveMemeBps: 2500n, lpMemeBps: 7250n };
  const curve = curveRisk({ ...input, plan: allocation, economics: null });
  assert.equal(curve.warning, curve.gap);
  assert.equal(curve.warning?.state, "extreme");
  assert.match(curve.gap!.value, /^−93\./);
  assert.equal(curve.incomplete, false);
  assert.equal(curveRisk({ ...input, plan: { ...allocation, lpMemeBps: 0n }, economics: null }).incomplete, true);
});

test("the graduation figures compact large quotes, retain the exact amounts and never round an unfinished raise up", () => {
  const virtual = 16_000_000n * unit;
  const target = 6_900_000n * unit;
  const data = curveRisk({ ...input, virtual, target, raised: 5_013_061_690_000_000n });
  assert.equal(data.virtual, "16M");
  assert.equal(data.target, "6.9M");
  assert.equal(data.raised, "5.01M");
  assert.equal(data.exact?.raised, "5,013,061.69");
  assert.equal(curveRisk({ ...input, target, raised: target - 1n }).raised, "6.89M");
  assert.equal(curveRisk({ ...input, target, raised: target }).raised, "6.9M");
  const close = curveRisk({ ...input, target: 6_904_000n * unit, raised: 6_901_000n * unit });
  assert.equal(close.raised, "6.9M");
  assert.equal(close.target, "6.9M");
  assert.equal(close.remaining, "3K");
  const tiny = curveRisk({ ...input, amount: n => n === 1n ? "0.000000001" : "1", target: unit + 1n, raised: unit });
  assert.equal(tiny.raised, "1");
  assert.equal(tiny.remaining, "0.000000001");
  assert.equal(curveRisk({ ...input, target, raised: target }).remaining, undefined);
  assert.equal(curveRisk({ ...input, virtual, quoteDecimals: null }).virtual, "—");
});

test("an early buy keeps very large reserve multiples readable without changing the risk band", () => {
  const early = curveRisk(input);
  assert.equal(early.facts.find(fact => fact.label === "Virtual ÷ raised")?.value, "600B×");
  assert.equal(early.warning, undefined);
  const large = shapeCheck(600_000n * unit, 17n * unit);
  assert.equal(large?.value, "100K× default");
  assert.equal(large?.state, "extreme");
});
