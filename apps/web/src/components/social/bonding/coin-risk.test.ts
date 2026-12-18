import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { riskCardText } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { checkLabel, checkNote, coinChecks, coinRiskModel, dockVerdictState, type DockVerdict } from "./coin-risk.ts";

const share: CoinShareModel = {
  coinType: "0x1::nova::NOVA", iconUrl: null, symbol: "NOVA", name: "Nova", quote: null, stage: "bonding",
  cap: "$48.2K", start: null, end: null, progress: 40, sellBurnBps: null, note: "", url: "https://blast.fun/c/1",
};
const share10 = (value: number) => ({ text: `${value / 100}%`, value, say: "" });

describe("coinChecks", () => {
  it("says nothing when no check has a figure", () => {
    assert.equal(coinChecks({}), null);
    assert.equal(coinChecks({ top10: { text: "", value: 0, say: "", none: true } })?.worst, undefined);
  });

  it("takes the worst band and names the checks it came from", () => {
    const checks = coinChecks({ top10: share10(1_500), dev: share10(600), liq: { text: "$9K", value: 9_000, say: "" } });
    assert.equal(checks?.worst, "watch");
    assert.equal(checks?.spoken, "Mixed on top 10 and dev");
  });

  it("calls a dev who sold risky whatever their share", () => {
    assert.equal(coinChecks({ dev: { text: "", value: 0, say: "", sold: true } })?.worst, "risk");
  });
});

describe("coinRiskModel", () => {
  const stats: CoinStats = { top10: share10(4_100), dev: { text: "", value: 0, say: "", sold: true }, snipers: { text: "", value: 0, say: "", none: true } };

  it("leads with Top 10, lists the other judged checks and leaves off what the page lacks", () => {
    const model = coinRiskModel({ share, checks: coinChecks(stats), holders: 1284, liquidity: null, burned: "12.4M NOVA" });
    assert.deepEqual(model?.verdict, { word: "Risky", state: "risk", spoken: "Risky on top 10 and dev" });
    assert.deepEqual(model?.top10, { bps: 4_100, text: "41%", state: "risk" });
    assert.deepEqual(model?.checks, [{ label: "Dev", value: "Sold", state: "risk" }]);
    assert.deepEqual(model?.facts.map(fact => fact.label), ["Holders", "Market cap", "Burned"]);
    assert.equal(model?.facts[0]?.value, "1,284");
  });

  it("lists the largest holder among the judged checks, after Top 10", () => {
    const model = coinRiskModel({ share, checks: coinChecks({ top10: share10(3_000), largest: share10(1_600) }), holders: null, liquidity: null, burned: null });
    assert.deepEqual(model?.verdict, { word: "Risky", state: "risk", spoken: "Risky on top 10 and largest holder" });
    assert.deepEqual(model?.checks, [{ label: "Largest holder", value: "16%", state: "risk" }]);
  });

  it("makes no card without a verdict", () => {
    assert.equal(coinRiskModel({ share, checks: coinChecks({ liq: { text: "$9K", value: 9_000, say: "" } }), holders: 3, liquidity: "$9K", burned: null }), null);
  });
});

describe("riskCardText", () => {
  it("draws Top 10 as the headline and as the bar, and the rest of the supply beside it", () => {
    const model = coinRiskModel({ share, checks: coinChecks({ top10: share10(2_550) }), holders: null, liquidity: null, burned: null });
    assert.ok(model);
    const text = riskCardText(model);
    assert.equal(text.headline, "25.5%");
    assert.equal(text.headlineLabel, "Top 10 hold");
    assert.equal(text.bar?.rest, "Rest, curve included 74.5%");
    assert.equal(text.verdict?.text, "Mixed on checks");
    assert.match(text.label, /Top 10 hold 25.5%/);
  });

  it("puts the verdict in the headline when Top 10 is not measured, without a chip repeating it", () => {
    const model = coinRiskModel({ share, checks: coinChecks({ dev: share10(80) }), holders: null, liquidity: null, burned: null });
    assert.ok(model);
    const text = riskCardText(model);
    assert.equal(text.headline, "Clean");
    assert.equal(text.headlineLabel, "Risk check");
    assert.equal(text.verdict, null);
    assert.equal(text.bar, null);
  });
});

describe("dockVerdictState: the dock's verdict column moves Buy and Sell at most once", () => {
  const risky: DockVerdict = { state: "risk", word: "Risky", spoken: "Risky on top 10", cause: "Top 10" };
  it("holds the room while the figures or the linked read are on their way, whichever finishes first", () => {
    for (const linked of [undefined, "loading", "ok", "failed"] as const) assert.equal(dockVerdictState(null, "loading", linked), "pending", `figures loading, linked ${linked}`);
    for (const figures of ["ready", "missing"] as const) {
      assert.equal(dockVerdictState(null, figures, undefined), "pending");
      assert.equal(dockVerdictState(null, figures, "loading"), "pending");
    }
  });
  it("collapses only when both have settled with nothing to say", () => {
    for (const figures of ["ready", "missing"] as const) for (const linked of ["ok", "watch", "risk", "failed"] as const) {
      assert.equal(dockVerdictState(null, figures, linked), null, `${figures} / ${linked}`);
    }
  });
  it("shows a verdict as soon as there is one", () => {
    assert.equal(dockVerdictState(risky, "ready", "loading"), risky);
    assert.equal(dockVerdictState(risky, "ready", "failed"), risky);
  });
});

describe("Top 10 that leaves out service wallets", () => {
  it("says so in the risk card's headline label and spoken label, and in the Checks label", () => {
    const top10 = { ...share10(2_550), excludesServices: true as const };
    const model = coinRiskModel({ share, checks: coinChecks({ top10 }), holders: null, liquidity: null, burned: null });
    assert.ok(model);
    assert.equal(model.top10?.excludesServices, true);
    const text = riskCardText(model);
    assert.equal(text.headlineLabel, "Top 10 excl. service wallets");
    assert.match(text.label, /Top 10 hold 25\.5%, service wallets left out/);
    assert.equal(checkLabel("top10", top10), "Top 10 excl. service wallets");
    assert.equal(checkLabel("top10", share10(2_550)), "Top 10");
    assert.equal(checkLabel("largest", top10), "Largest excl. service wallets");
    assert.equal(checkLabel("largest", share10(900)), "Largest holder");
    assert.match(checkNote("largest", top10) ?? "", /^Largest holder’s share, leaving out .*gas station/);
    assert.equal(checkNote("top10", share10(2_550)), undefined);
  });
});
