import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { riskCardText } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { checkLabel, checkNote, coinChecks, coinRiskModel, dockVerdictState, judgedChecks, levelReason, SUPPLY_NOTE } from "./coin-risk.ts";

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

  // Jose, 2026-12-19: the dev's band is what it holds (5% / 12%); a sale has no band until the
  // indexer gives what the dev bought, so a dev who sold everything is not High on that alone.
  it("bands the dev on what it holds, not on having sold", () => {
    assert.equal(coinChecks({ dev: { text: "Holds 0% · sold", value: 0, say: "" } })?.worst, "ok");
    assert.equal(coinChecks({ dev: { text: "Holds 5.0% · sold", value: 500, say: "" } })?.worst, "watch");
    assert.equal(coinChecks({ dev: { text: "Holds 34.8% · sold", value: 3_480, say: "" } })?.worst, "risk");
  });

  // Jose, 2026-12-19: a largest holder above 10% of supply is High.
  it("calls a largest holder above 10% high, and 10% itself medium", () => {
    assert.equal(coinChecks({ largest: share10(499) })?.worst, "ok");
    assert.equal(coinChecks({ largest: share10(1_000) })?.worst, "watch");
    assert.equal(coinChecks({ largest: share10(1_001) })?.worst, "risk");
  });

  it("keeps a card for an answered Bundle when no share has a figure", () => {
    assert.equal(coinChecks({}, "watch")?.worst, "watch");
    assert.deepEqual(coinChecks({}, "watch")?.rows, []);
  });
});

describe("the share card's Dev cell", () => {
  it("reads the holding, with sold only when the dev sold", () => {
    const model = (text: string, value: number) => coinRiskModel({ share, ...judgedChecks({ top10: share10(1_000), dev: { text, value, say: "" } }, "ok"), ...none });
    assert.deepEqual(model("Holds 34.8% · sold", 3_480)?.checks, [{ label: "Dev holds", value: "34.8% · sold", state: "risk" }]);
    assert.deepEqual(model("Holds 5.1% · hasn’t sold", 510)?.checks, [{ label: "Dev holds", value: "5.1%", state: "watch" }]);
  });
  it("keeps how much of its buy the dev sold, without \"of buy\"", () => {
    const model = coinRiskModel({ share, ...judgedChecks({ top10: share10(1_000), dev: { text: "Holds 0% · sold 100% of buy", value: 0, sellPercent: 100, sold: true, say: "" } }, "ok"), ...none });
    assert.deepEqual(model?.checks, [{ label: "Dev holds", value: "0% · sold 100%", state: "risk" }]);
  });
  it("gives a sale with no share to place no band", () => {
    assert.equal(coinChecks({ dev: { text: "Has sold", value: 0, sold: true, unbanded: true, say: "" } })?.worst, undefined);
  });
});

describe("levelReason", () => {
  const dev = { text: "Holds 34.8% · sold", value: 3_480, say: "" };
  it("names the check that set the level, with its figure", () => {
    const checks = coinChecks({ top10: share10(1_500), largest: { ...share10(1_100), text: "11.0%" }, dev });
    assert.equal(levelReason(checks, "risk"), "dev holds 34.8%", "the dev names it first when both are High");
    assert.equal(levelReason(coinChecks({ top10: { ...share10(4_500), text: "45%" }, largest: { ...share10(1_100), text: "11.0%" } }), "risk"), "largest holder 11.0%");
    assert.equal(levelReason(coinChecks({ top10: share10(1_500), dev }), "risk"), "dev holds 34.8%");
    assert.equal(levelReason(coinChecks({ top10: { ...share10(3_000), text: "30.0%" } }), "watch"), "top 10 hold 30.0%");
  });
  // Jose, 2026-12-19: selling under 30% of the buy is fine, 30–50% Medium, over 50% High; the Dev
  // row's level is the worse of holding (5/12) and selling, and the reason names the part that set it.
  it("bands the Dev row by the worse of holding and selling, and names that part", () => {
    const devRow = (value: number, sellPercent: number, text: string) => coinChecks({ dev: { text, value, sellPercent, sold: true as const, say: "" } });
    assert.equal(devRow(0, 29, "Holds 0% · sold 29% of buy")?.worst, "ok");
    assert.equal(devRow(0, 30, "Holds 0% · sold 30% of buy")?.worst, "watch");
    assert.equal(devRow(0, 50, "Holds 0% · sold 50% of buy")?.worst, "watch");
    const sold = devRow(0, 51, "Holds 0% · sold 51% of buy");
    assert.equal(sold?.worst, "risk");
    assert.equal(levelReason(sold, "risk"), "dev sold 51% of buy");
    const both = devRow(3_480, 56, "Holds 34.8% · sold 56% of buy");
    assert.equal(levelReason(both, "risk"), "dev holds 34.8%", "the holding names it when both are High");
    const held = devRow(1_300, 40, "Holds 13.0% · sold 40% of buy");
    assert.equal(held?.worst, "risk");
    assert.equal(levelReason(held, "risk"), "dev holds 13.0%");
    const mixed = devRow(600, 60, "Holds 6.0% · sold 60% of buy");
    assert.equal(levelReason(mixed, "risk"), "dev sold 60% of buy", "selling set High above a Medium holding");
  });
  it("names Bundle only when no share check does, and says nothing over Low", () => {
    const bundle = { label: "Bundle", value: "Yes · 6.2%", state: "watch" as const };
    assert.equal(levelReason(coinChecks({ top10: share10(1_500) }, "watch"), "watch", bundle), "bundle 6.2%");
    assert.equal(levelReason(coinChecks({ top10: share10(1_500) }), "ok"), null);
  });
});

describe("coinRiskModel", () => {
  const stats: CoinStats = { top10: share10(4_100), dev: { text: "Holds 34.8% · sold", value: 3_480, say: "" }, snipers: { text: "", value: 0, say: "", none: true } };

  it("leads with Top 10, lists the other judged checks and leaves off what the page lacks", () => {
    const model = coinRiskModel({ share, ...judgedChecks(stats, "watch"), bundle: { label: "Bundle", value: "Yes · 12%", state: "watch" }, holders: 1284, liquidity: null, burned: "12.4M NOVA" });
    assert.equal(model?.state, "risk");
    assert.deepEqual(model?.top10, { bps: 4_100, text: "41%", state: "risk" });
    assert.deepEqual(model?.checks, [{ label: "Dev holds", value: "34.8% · sold", state: "risk" }, { label: "Bundle", value: "Yes · 12%", state: "watch" }]);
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
    assert.equal(checkNote("top10", share10(2_550)), SUPPLY_NOTE);
    assert.match(checkNote("top10", top10) ?? "", /gas station and payout wallets\. Shares are of the whole supply/);
  });
});
