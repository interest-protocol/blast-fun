import assert from "node:assert/strict";
import test from "node:test";
import { deriveLaunchEconomics } from "@interest-protocol/blast-sdk/launchpad";
import { createQuotes } from "@blast/core/modules/social/contracts/create.ts";
import { blankLaunchDraft, LAUNCH_DEAD_ADDRESS, LAUNCH_DEFAULT_RAISE_USD, launchAmountsForTarget, launchDefaultAmounts } from "@blast/core/modules/social/launch/model.ts";

import { fewHoldersStat } from "./coin-checks.ts";
import { coinChecks, dockVerdict, judgedChecks, levelReason, riskFacts, shownVerdict, THIN_POOL_USD, type CheckStats, type LinkedVerdictInput } from "./coin-risk.ts";
import { curveRisk, shapeCheck } from "./curve-risk.ts";

const unit = 1_000_000_000n;
const atomicSupply = unit * unit;
const plan = {
  curveMemeBps: 8_194n, lpMemeBps: 1_556n, protocolMemeBps: 250n, lpQuoteBps: 9_850n, protocolQuoteBps: 150n, recipients: [],
};
const input = {
  plan, virtual: 600n * unit, target: 1700n * unit, raised: 1n, dev: null, launcher: null, amount: String, quote: "SUI",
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

test("a payout says whether it goes to the Dev, the launcher or somebody else", () => {
  const [dev, launcher, other] = ["d", "a", "b"].map((digit) => `0x${digit.repeat(64)}`) as [string, string, string];
  const paid = { ...plan, recipients: [dev, launcher, other].map((destination) => ({ recipient: { destination, vestingTerms: null }, memeBps: 100n, quoteBps: 0n })) };
  const names = (wallets: Readonly<{ dev: string | null; launcher: string | null }>) => curveRisk({ ...input, plan: paid, ...wallets }).allocations.filter((row) => row.address).map((row) => row.name);
  assert.deepEqual(names({ dev, launcher }), ["Dev", "Launcher", "0xbbbb…bbbb"]);
  assert.deepEqual(names({ dev: launcher, launcher }), ["0xdddd…dddd", "Dev", "0xbbbb…bbbb"], "one wallet has one name");
});

test("a coin launched on the form's defaults is Low in every quote coin, before anyone buys it", () => {
  for (const { quote_type, decimals } of createQuotes()) {
    // Real price ranges: a meme quote coin, a dollar coin or SUI, and Bitcoin.
    for (const usd of decimals === 8 ? [60_000, 100_000] : [0.0004, 1, 3.7]) {
      const draft = { ...blankLaunchDraft(quote_type), ...launchDefaultAmounts(quote_type, usd)! };
      const atoms = (n: number) => BigInt(Math.round(n * 10_000)) * 10n ** BigInt(decimals) / 10_000n;
      const curve = curveRisk({ ...input, economics: null, quoteDecimals: decimals,
        plan: { ...plan, curveMemeBps: BigInt(draft.curve_bps), lpMemeBps: BigInt(draft.pool_bps) },
        virtual: atoms(draft.virtual_quote), target: atoms(draft.graduation_target), raised: 0n });
      assert.equal(curve.gap?.value, "0%", `${quote_type} at $${usd}`);
      assert.equal(curve.warning, undefined);
      const checks = coinChecks({ curve, holders: { text: "None", value: 0, say: "", unbanded: true } });
      assert.equal(shownVerdict(checks, "none"), "ok");
      assert.equal(dockVerdict(checks, "none"), "ok");
    }
  }
  // Both sides of the pool a default launch opens, less Blast's 1.5% of the raise.
  assert.ok(LAUNCH_DEFAULT_RAISE_USD * 0.985 * 2 > THIN_POOL_USD.medium, "its pool is not a thin one");
});

test("an hour-old coin on the defaults still warns for who holds it and who sold", () => {
  const share = (value: number) => ({ text: `${value / 100}%`, value, say: "" });
  const fresh = { curve: curveRisk({ ...input, raised: 0n }), holders: fewHoldersStat(3, true) };
  const level = (stats: CheckStats, linked: LinkedVerdictInput = "none") => judgedChecks({ ...fresh, ...stats }, linked).level;
  assert.equal(level({ dev: share(100), largest: share(100), top10: share(300) }), "ok");
  assert.deepEqual([level({ dev: share(500) }), level({ dev: share(1_200) })], ["watch", "risk"]);
  assert.deepEqual([level({ largest: share(500) }), level({ largest: share(1_100) })], ["watch", "risk"]);
  assert.deepEqual([level({ top10: share(4_500) }), level({ snipers: share(900) }), level({}, "risk")], ["risk", "risk", "risk"]);
  assert.equal(level({ dev: { ...share(0), sold: true, sellPercent: 60 } }), "risk", "the dev sold most of its buy");
  assert.equal(level({ dev: { ...share(0), sold: true } }), null, "the dev sold an amount nobody measured");
  assert.equal(level({ unread: true }), null, "a share nobody has read yet is not Low");
  assert.deepEqual(riskFacts(coinChecks(fresh)).map(({ label, value, state }) => [label, value, state]), [["Holders", "Only 3 · new coin", undefined]]);
});

// 895 of the 1,063 launches up to 2026-12-22 have the first default's shape, on one of its two splits.
test("a coin launched on an earlier default stays Low", () => {
  for (const [curveMemeBps, lpMemeBps, change] of [[7_823n, 1_927n, "0%"], [7_750n, 2_000n, "−4.57%"]] as const) {
    const curve = curveRisk({ ...input, economics: null, plan: { ...plan, curveMemeBps, lpMemeBps }, virtual: 8_000n * unit, target: 8_000n * unit });
    assert.equal(curve.start?.value, "Default");
    assert.equal(curve.gap?.value, change);
    assert.equal(curve.warning, undefined);
    assert.equal(curve.incomplete, false);
    assert.equal(judgedChecks({ curve, holders: fewHoldersStat(0, true) }, "none").level, "ok");
  }
});

test("shape grades use the target, at exact boundaries, on either side", () => {
  for (const [multiple, state] of [[2n, "watch"], [5n, "risk"], [20n, "extreme"]] as const) {
    assert.equal(shapeCheck(6n, 17n * multiple)?.state, state);
    assert.notEqual(shapeCheck(6n, 17n * multiple - 1n)?.state, state);
  }
  // Up to the first default (17 beside 17) a higher start is no warning; past it, the distance from today's default counts.
  for (const [virtual, state] of [[12n, undefined], [17n, undefined], [18n, "watch"], [29n, "watch"], [30n, "risk"], [119n, "risk"], [120n, "extreme"]] as const) {
    assert.equal(shapeCheck(virtual, 17n)?.state, state, `${virtual} beside 17`);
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
  assert.equal(values["Est. burn by graduation"], "24.98%");
  assert.equal(values["Supply to one wallet"], "10%");
  assert.equal(values["Supply to wallets"], undefined);
  assert.equal(curve.allocations.at(-1)?.name, "0xdead");
  assert.equal(curve.caps, undefined);
});

test("a default curve's market cap stays where it is as it graduates", () => {
  const burns = { ...input.burns, burned: 0n, pending: 0n, toBurn: input.economics.terminalCurveMeme };
  assert.deepEqual(curveRisk({ ...input, burns, quoteUsd: "1.775" }).caps, { end: "$15K", open: "$15K" });
});

test("USD market caps use the live reserve and deduct pending burns only once", () => {
  const burns = { ...input.burns, supply: 1100n, burned: 50n, pending: 50n, toBurn: 250n };
  const economics = { ...input.economics, liquidityQuote: 750_000_000n, liquidityMeme: 100n };
  const launch = { ...input, virtual: 100n * unit, target: 300n * unit, burns, economics, quoteDecimals: 6, quoteUsd: "0.001" };
  // 800 coins can be owned: 400,000 quote × 800 / 200 and 750 quote × 800 / 100, at $0.001 per quote.
  assert.deepEqual(curveRisk(launch).caps, {
    end: "$1.6K", open: "$6",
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

test("a 25.19% lower pool price is Medium by itself, and the default launch beside it stays Low", () => {
  const quote = createQuotes().find(q => q.symbol === "SOLO")!;
  const target = 20_000_000;
  const defaults = launchAmountsForTarget(quote.quote_type, target)!;
  const at = (amount: number) => curveRisk({ ...input, economics: null, target: BigInt(target) * unit, virtual: BigInt(amount) * unit });
  const standard = at(defaults.virtual_quote);
  const lower = at(4_235_000);
  const holder = { text: "3.1%", value: 310, say: "3.1%" };
  assert.equal(standard.gap?.value, "0%");
  assert.equal(dockVerdict(coinChecks({ curve: standard, largest: holder }), "ok"), "ok");
  assert.equal(lower.gap?.value, "−25.19%");
  assert.equal(lower.start?.state, undefined);
  assert.equal(lower.warning, lower.gap);
  const stats = { curve: lower, largest: holder };
  assert.equal(dockVerdict(coinChecks(stats), "ok"), "watch");
  assert.equal(levelReason(coinChecks(stats), "watch"), "est. price change −25.19%");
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
    liquidityQuote: (input.virtual + input.target) * 81n / 100n };
  assert.equal(curveRisk({ ...input, economics }).gap?.state, undefined);
  const burns = { ...input.burns, burned: 0n, pending: 10n, toBurn: 200n };
  for (const quoteUsd of [null, "0.001"]) {
    const curve = curveRisk({ ...input, economics, burns, quoteUsd });
    assert.equal(curve.gap?.value, "−23.05%");
    assert.equal(curve.gap?.state, "watch");
  }
});

// Jose, 2026-12-23: 10% is Low, and from 20% to 30% it turns Medium, then High.
test("a price drop at graduation is graded without any wallet payouts", () => {
  const at = (drop: bigint) => curveRisk({ ...input, economics: {
    ...input.economics, terminalCurveMeme: 10_000n, liquidityMeme: 10_000n,
    liquidityQuote: (input.virtual + input.target) * (10_000n - drop) / 10_000n,
  } }).gap?.state;
  assert.equal(at(1_000n), undefined);
  assert.equal(at(1_999n), undefined);
  assert.equal(at(2_000n), "watch");
  assert.equal(at(2_999n), "watch");
  assert.equal(at(3_000n), "risk");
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
  assert.deepEqual(rows(230n), [{ label: "Est. burn by graduation", value: "30%" }]);
  assert.deepEqual(rows(null), [{ label: "Burned", value: "10%" }]);
  assert.deepEqual(rows(950n), []);
});
