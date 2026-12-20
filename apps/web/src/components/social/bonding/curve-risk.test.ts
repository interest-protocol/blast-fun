import assert from "node:assert/strict";
import test from "node:test";
import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { CREATE_QUOTES } from "@blast/core/modules/social/contracts/create.ts";
import { LAUNCH_DEAD_ADDRESS, launchAmountsForTarget } from "@blast/core/modules/social/launch/model.ts";

import { coinChecks, dockVerdict, levelReason, shownVerdict } from "./coin-risk.ts";
import { curveRisk, shapeCheck } from "./curve-risk.ts";

const unit = 1_000_000_000n;
const atomicSupply = unit * unit;
const plan = {
  curveMemeBps: 8_194n, lpMemeBps: 1_556n, protocolMemeBps: 250n, lpQuoteBps: 9_850n, protocolQuoteBps: 150n, recipients: [],
};
const input = {
  plan, virtual: 600n * unit, target: 1700n * unit, raised: 1n, launcher: null, amount: String, quote: "SUI",
  burns: { sell: null, supply: atomicSupply, burned: null, toBurn: null }, quoteDecimals: 9,
  economics: deriveLaunchEconomics({ atomicSupply, allocationPlan: plan, virtualQuote: 600n * unit, graduationTarget: 1700n * unit }),
};

test("a default curve with no buyers or one atom raised is neutral", () => {
  for (const raised of [0n, 1n]) {
    const curve = curveRisk({ ...input, raised });
    assert.equal(curve.warning, undefined);
    assert.equal(curve.facts.some(f => /virtual|starting price/i.test(f.label)), false);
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
  assert.match(levelReason(checks, "extreme")!, /starting price .*% above default/);
  const values = Object.fromEntries(curve.facts.map(f => [f.label, f.value]));
  assert.equal(values["Est. price change"], "−99.87%");
  assert.equal(values["Funds to pool"], "98.5%");
  assert.equal(values["Burn per sale"], "2%");
  assert.equal(values["Burned"], "24.98% est. at graduation");
  assert.equal(values["Supply to one wallet"], "10%");
  assert.equal(values["Supply to wallets"], undefined);
  assert.equal(curve.allocations.at(-1)?.name, "0xdead");
  assert.equal(curve.caps, undefined);
});

test("USD market caps use the live reserve and deduct pending burns only once", () => {
  const burns = { ...input.burns, supply: 1100n, burned: 50n, pending: 50n, toBurn: 250n };
  const economics = { ...input.economics, liquidityQuote: 750_000_000n, liquidityMeme: 100n };
  const launch = { ...input, virtual: 100n * unit, target: 300n * unit, burns, economics, quoteDecimals: 6, quoteUsd: "0.001" };
  // 400,000 quote × 1,000 / 200 and 750 quote × 800 / 100, at $0.001 per quote.
  assert.deepEqual(curveRisk(launch).caps, {
    end: "$2K", open: "$6", change: { label: "Est. market cap change", value: "−99.7%", decrease: true },
  });
  assert.equal(curveRisk({ ...launch, quoteUsd: null }).caps, undefined);
  assert.equal(curveRisk({ ...launch, quoteUsd: "0" }).caps, undefined);
  assert.equal(curveRisk({ ...launch, burns: { ...burns, toBurn: null } }).caps, undefined);
  assert.equal(curveRisk({ ...launch, burns: { ...burns, burned: null } }).caps, undefined);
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

test("starting price comparisons show direction and do not depend on buyer deposits", () => {
  assert.equal(shapeCheck(6n, 17n)?.value, "Default");
  assert.equal(shapeCheck(3n, 17n)?.value, "50% below default");
  assert.equal(shapeCheck(12n, 17n)?.value, "100% above default");
  assert.equal(shapeCheck(600_000n * unit, 17n * unit)?.state, "extreme");
  assert.deepEqual(curveRisk(input).facts, curveRisk({ ...input, raised: 500n * unit }).facts);
});

test("a 25.19% lower pool price with no wallet payouts leaves otherwise Low checks at Low", () => {
  const quote = CREATE_QUOTES.find(q => q.symbol === "ONE")!;
  const target = 20_000_000;
  const defaults = launchAmountsForTarget(quote.quote_type, target)!;
  const at = (amount: number) => curveRisk({ ...input, economics: null, target: BigInt(target) * unit, virtual: BigInt(amount) * unit });
  const standard = at(defaults.virtual_quote);
  const lower = at(4_235_000);
  const holder = { text: "3.1%", value: 310, say: "3.1%" };
  assert.equal(standard.gap?.value, "+0.01%");
  assert.equal(dockVerdict(coinChecks({ curve: standard, largest: holder }), "ok"), "ok");
  assert.equal(lower.gap?.value, "−25.19%");
  assert.equal(lower.start?.state, undefined);
  assert.equal(lower.gap?.decrease, true);
  assert.equal(lower.warning, undefined);
  const stats = { curve: lower, largest: holder };
  assert.equal(dockVerdict(coinChecks(stats), "ok"), "ok");
  assert.equal(dockVerdict(coinChecks(stats, "watch"), "watch"), "watch");
  assert.equal(dockVerdict(coinChecks({ ...stats, largest: { text: "12%", value: 1200, say: "12%" } }), "ok"), "risk");
  assert.equal(dockVerdict(coinChecks({ ...stats, unread: true }), "ok"), null);
  assert.equal(dockVerdict(coinChecks(stats), "loading"), null);
  const pool = lower.facts.find(fact => fact.label === "Funds to pool");
  assert.equal(pool?.value, "98.5%");
  assert.equal(lower.facts.find(fact => fact.label === "Blast fee")?.value, "1.5%");
  assert.equal(lower.facts.some(fact => fact.label === "Funds to wallets"), false);
  assert.ok(!lower.facts.includes(lower.start!));
});

test("sell burns move the projected price across the warning boundary even without a USD rate", () => {
  const economics = { ...input.economics, terminalCurveMeme: 200n, liquidityMeme: 200n,
    liquidityQuote: (input.virtual + input.target) * 51n / 100n };
  assert.equal(curveRisk({ ...input, economics }).gap?.state, undefined);
  const burns = { ...input.burns, burned: 0n, pending: 10n, toBurn: 200n };
  for (const quoteUsd of [null, "0.001"]) {
    const curve = curveRisk({ ...input, economics, burns, quoteUsd });
    assert.equal(curve.gap?.value, "−51.55%");
    assert.equal(curve.gap?.state, "risk");
  }
});

test("severe price drops still warn even without any wallet payouts", () => {
  const at = (drop: bigint) => curveRisk({ ...input, economics: {
    ...input.economics, terminalCurveMeme: 10_000n, liquidityMeme: 10_000n,
    liquidityQuote: (input.virtual + input.target) * (10_000n - drop) / 10_000n,
  } }).gap?.state;
  assert.equal(at(4_999n), undefined);
  assert.equal(at(5_000n), "risk");
  assert.equal(at(8_999n), "risk");
  assert.equal(at(9_000n), "extreme");
});

test("a direct allocation counts even below 5%, while coins sent to burn do not", () => {
  const at = (address: string) => curveRisk({ ...input, economics: null, plan: {
    ...plan, curveMemeBps: plan.curveMemeBps - 100n, recipients: [recipient(address, 100n)],
  } });
  const wallet = at("0x1");
  assert.equal(wallet.incomplete, false);
  assert.equal(wallet.warning?.label, "Supply to one wallet");
  assert.equal(wallet.warning?.state, "watch");
  assert.equal(at(LAUNCH_DEAD_ADDRESS).warning, undefined);
  const incomplete = curveRisk({ ...input, plan: { ...plan, lpQuoteBps: 9800n } });
  assert.equal(incomplete.incomplete, true);
  assert.equal(shownVerdict(coinChecks({ curve: incomplete }, "ok"), "ok"), null);
});

test("a wallet share of the raise warns even if the pool gets over 90% and the wallet gets no tokens", () => {
  const withPayout = { ...plan, lpQuoteBps: 9_350n, recipients: [{ ...recipient("0x1", 0n), quoteBps: 500n }] };
  const curve = curveRisk({ ...input, plan: withPayout, economics: null });
  assert.equal(curve.incomplete, false);
  assert.equal(curve.warning?.label, "Funds to wallets");
  assert.equal(curve.warning?.value, "5%");
  assert.equal(dockVerdict(coinChecks({ curve }), "ok"), "watch");
  assert.equal(curve.facts.find(f => f.label === "Funds to pool")?.value, "93.5%");
});

test("Risk combines the burn in one row and counts the pending sell burn once", () => {
  const burns = { sell: null, supply: 1000n, burned: 70n, pending: 30n, toBurn: 230n };
  const rows = (toBurn: bigint | null) => curveRisk({ ...input, burns: { ...burns, toBurn } }).facts.filter(f => /burn/i.test(f.label));
  assert.deepEqual(rows(230n), [{ label: "Burned", value: "30% est. at graduation" }]);
  assert.deepEqual(rows(null), [{ label: "Burned", value: "10%" }]);
  assert.deepEqual(rows(950n), []);
});
