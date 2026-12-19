import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { riskCardText } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { checkLabel, checkNote, coinChecks, coinRiskModel, dockVerdictState, judgedChecks } from "./coin-risk.ts";

const share: CoinShareModel = {
  coinType: "0x1::nova::NOVA", iconUrl: null, symbol: "NOVA", name: "Nova", quote: null, stage: "bonding",
  cap: "$48.2K", start: null, end: null, progress: 40, sellBurnBps: null, note: "", url: "https://blast.fun/c/1",
};
/** A page with none of the card's other figures. */
const none = { bundle: null, holders: null, liquidity: null, burned: null };
const share10 = (value: number) => ({ text: `${value / 100}%`, value, say: "" });

describe("coinChecks", () => {
  it("says nothing when no check has a figure", () => {
    assert.equal(coinChecks({}), null);
    assert.equal(coinChecks({ top10: { text: "", value: 0, say: "", none: true } })?.worst, undefined);
  });

  it("takes the worst band, Bundle's included", () => {
    const checks = coinChecks({ top10: share10(1_500), dev: share10(600), liq: { text: "$9K", value: 9_000, say: "" } });
    assert.equal(checks?.worst, "watch");
    assert.equal(coinChecks({ top10: share10(1_500) }, "risk")?.worst, "risk");
  });

  it("calls a dev who sold high risk whatever their share", () => {
    assert.equal(coinChecks({ dev: { text: "", value: 0, say: "", sold: true } })?.worst, "risk");
  });
});

describe("coinRiskModel", () => {
  const stats: CoinStats = { top10: share10(4_100), dev: { text: "", value: 0, say: "", sold: true }, snipers: { text: "", value: 0, say: "", none: true } };

  it("leads with Top 10, lists the other judged checks and leaves off what the page lacks", () => {
    const model = coinRiskModel({ share, ...judgedChecks(stats, "watch"), bundle: { label: "Bundle", value: "Yes · 12%", state: "watch" }, holders: 1284, liquidity: null, burned: "12.4M NOVA" });
    assert.equal(model?.state, "risk");
    assert.deepEqual(model?.top10, { bps: 4_100, text: "41%", state: "risk" });
    assert.deepEqual(model?.checks, [{ label: "Dev", value: "Sold", state: "risk" }, { label: "Bundle", value: "Yes · 12%", state: "watch" }]);
    assert.deepEqual(model?.facts.map(fact => fact.label), ["Holders", "Market cap", "Burned"]);
    assert.equal(model?.facts[0]?.value, "1,284");
  });

  it("lists the largest holder among the judged checks, after Top 10", () => {
    const model = coinRiskModel({ share, ...judgedChecks({ top10: share10(3_000), largest: share10(1_600) }, undefined), ...none });
    assert.equal(model?.state, "risk");
    assert.deepEqual(model?.checks, [{ label: "Largest holder", value: "16%", state: "risk" }]);
  });

  it("makes no card without a level, or while the page still waits for one", () => {
    assert.equal(coinRiskModel({ share, ...judgedChecks({ liq: { text: "$9K", value: 9_000, say: "" } }, undefined), ...none }), null);
    assert.equal(coinRiskModel({ share, ...judgedChecks({ top10: share10(1_000) }, "loading"), ...none }), null);
  });
});

describe("riskCardText", () => {
  it("draws Top 10 as the headline and as the bar, and the rest of the supply beside it", () => {
    const model = coinRiskModel({ share, ...judgedChecks({ top10: share10(2_550) }, "ok"), ...none });
    assert.ok(model);
    const text = riskCardText(model);
    assert.equal(text.headline, "25.5%");
    assert.equal(text.headlineLabel, "Top 10 hold");
    assert.equal(text.bar?.rest, "Rest, curve included 74.5%");
    assert.equal(text.verdict?.text, "Medium risk");
    assert.match(text.label, /Medium risk, Top 10 hold 25\.5%/);
  });

  it("puts the level in the headline when Top 10 is not measured, without a chip repeating it", () => {
    const model = coinRiskModel({ share, ...judgedChecks({ dev: share10(80) }, "ok"), ...none });
    assert.ok(model);
    const text = riskCardText(model);
    assert.equal(text.headline, "Low");
    assert.equal(text.headlineLabel, "Risk");
    assert.equal(text.verdict, null);
    assert.equal(text.bar, null);
  });
});

describe("dockVerdictState: the dock's verdict column moves Buy and Sell at most once", () => {
  it("holds the room while the figures or the linked read are on their way, whichever finishes first", () => {
    for (const linked of [undefined, "loading", "ok", "failed"] as const) assert.equal(dockVerdictState(null, "loading", linked), "pending", `figures loading, linked ${linked}`);
    for (const figures of ["ready", "missing"] as const) {
      assert.equal(dockVerdictState(null, figures, undefined), "pending");
      assert.equal(dockVerdictState(null, figures, "loading"), "pending");
    }
  });
  it("collapses only when both have settled with nothing to say", () => {
    for (const figures of ["ready", "missing"] as const) for (const linked of ["ok", "watch", "risk", "failed", "none"] as const) {
      assert.equal(dockVerdictState(null, figures, linked), null, `${figures} / ${linked}`);
    }
  });
  it("shows a level as soon as there is one", () => {
    assert.equal(dockVerdictState("risk", "ready", "loading"), "risk");
    assert.equal(dockVerdictState("risk", "ready", "failed"), "risk");
  });
});

describe("Top 10 that leaves out service wallets", () => {
  it("says so in the risk card's headline label and spoken label, and in the Checks label", () => {
    const top10 = { ...share10(2_550), excludesServices: true as const };
    const model = coinRiskModel({ share, ...judgedChecks({ top10 }, "ok"), ...none });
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
