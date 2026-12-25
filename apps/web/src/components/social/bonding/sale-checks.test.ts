import assert from "node:assert/strict";
import test from "node:test";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { fixtureDetail } from "../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { judgedChecks, levelReason } from "./coin-risk.ts";
import { saleCheckStats } from "./sale-checks.ts";

const base = fixtureDetail("mrdn");
type Terms = NonNullable<SocialPresaleDetail["terms"]>;
type Recipient = Terms["supply"]["recipients"][number];

/** A sale with nothing to warn about: no team, a deep pool, a launch above what backers pay, nobody in yet. */
function sale(change: Readonly<{ presale?: Partial<SocialPresaleDetail["presale"]>; terms?: Partial<Terms>; recipients?: readonly Recipient[]; commitments?: readonly string[] }> = {}): SocialPresaleDetail {
  const terms = base.terms!;
  const top = (change.commitments ?? []).map((commitment_atoms, index) => ({ ...base.backers.top[0]!, wallet: `0x${index}`, commitment_atoms }));
  return {
    ...base,
    presale: { ...base.presale, raised_atoms: "0", target_atoms: "1000", target_usd: "10000", participants: top.length, ...change.presale },
    backers: { ...base.backers, top },
    terms: {
      ...terms, presale_price_quote: "0.0002", launch_price_quote: "0.0003", raise: { ...terms.raise, pool_bps: 9_800 }, ...change.terms,
      supply: { ...terms.supply, participants: { ...terms.supply.participants, bps: 4_500 }, recipients: change.recipients ?? [] },
    },
  };
}
const wallet = (bps: number, lock?: Recipient["lock"], address = "0x7e"): Recipient => ({ address, bps, amount: "1", vesting: null, ...(lock !== undefined && { lock }) });

function risk(detail: SocialPresaleDetail, counted?: number) {
  const { checks, level } = judgedChecks(saleCheckStats(detail, counted), "none");
  return { level, reason: levelReason(checks, level), text: (key: string) => checks?.rows.find((row) => row.key === key)?.stat.text };
}

// Fails if any of the sale's own checks loses its band, or the reason names another check's figure.
test("the worst check sets a sale's level and names it", () => {
  assert.deepEqual([risk(sale()).level, risk(sale()).reason], ["ok", null]);
  const below = risk(sale({ terms: { presale_price_quote: "14.8133333333", launch_price_quote: "12.0975555556" } }));
  assert.deepEqual([below.level, below.reason], ["watch", "starts −18%"]);
  const team = risk(sale({ recipients: [wallet(1_900)], terms: { presale_price_quote: "14.8", launch_price_quote: "12" } }));
  assert.deepEqual([team.level, team.reason], ["risk", "team 19.0%"], "a High is named over the launch price's Medium");
  assert.deepEqual([risk(sale({ presale: { target_usd: "2500" } })).level, risk(sale({ presale: { target_usd: "2500" } })).reason], ["watch", "pool $4.9K"], "both sides of the pool, as on a coin's page");
  assert.equal(risk(sale({ presale: { target_usd: "500" } })).level, "risk");
});

// Fails if a figure nobody read passes for a good one.
test("a figure the read did not answer never lets a sale say Low", () => {
  assert.equal(risk({ ...sale(), terms: null }).level, null);
  assert.equal(risk(sale({ presale: { target_usd: null } })).level, null);
  assert.equal(risk(sale({ terms: { launch_price_quote: null } })).level, null);
  assert.equal(risk(sale({ presale: { participants: 3 } })).level, null, "backers the read counts and does not list");
  assert.equal(risk({ ...sale({ presale: { participants: 3 }, recipients: [wallet(1_900)] }) }).level, "risk", "a High stands over it");
  const early = sale({ presale: { raised_atoms: "1" }, commitments: ["1"] });
  assert.deepEqual([risk(sale(), 3).level, risk(early, 2).level, risk(early, 1).level], [null, null, "ok"], "backers the screen counts and the read has not met");
});

// Fails if the first backer adds rows to the card, which pushes what is under it, or "None yet" stands over backers nobody listed.
test("the backers' rows are there before the first backer", () => {
  const rows = (detail: SocialPresaleDetail, counted?: number) => ["largest", "top10"].map(risk(detail, counted).text);
  assert.deepEqual([rows(sale()), rows(sale(), 3), rows(sale({ presale: { participants: 3 } }))], [["None yet", "None yet"], [undefined, undefined], [undefined, undefined]]);
});

// Fails if the first backer of an empty sale reads as owning it, or an oversubscribed one keeps a share it no longer gets.
test("a backer's share is of the whole supply, against the target until the raise passes it", () => {
  const filling = risk(sale({ presale: { raised_atoms: "100" }, commitments: ["100"] }));
  assert.deepEqual([filling.text("largest"), filling.text("top10"), filling.level], ["4.5%", "4.5%", "ok"]);
  const over = risk(sale({ presale: { raised_atoms: "4000" }, commitments: ["1000", "500"] }));
  assert.deepEqual([over.text("largest"), over.text("top10"), over.reason], ["11.2%", "16.8%", "top backer 11.2%"]);
  assert.equal(risk(sale({ presale: { target_atoms: "1000000000" }, commitments: ["1"] })).text("largest"), "<0.1%", "someone is in, so never 0%");
});

// Fails if an unread lock reads as "unlocked", or coins sent to a burn address count as the team's.
test("the team's row says whether it can sell at launch, and that it does not know", () => {
  const month = 30 * 86_400_000;
  const lock = (months: number) => ({ cliff_ms: "0", duration_ms: String(months * month) });
  const text = (...recipients: Recipient[]) => risk(sale({ recipients })).text("dev");
  assert.deepEqual([
    text(), text(wallet(1_900)), text(wallet(1_000, null), wallet(900)), text(wallet(1_900, null)),
    text(wallet(1_000, lock(12)), wallet(900, lock(6))), text(wallet(1_000, lock(6)), wallet(900, null)), text(wallet(1_900, null, `0x${"0".repeat(64)}`)),
  ], ["None", "19.0% · lock unknown", "19.0% · lock unknown", "19.0% · unlocked", "19.0% · vests 6 mo", "19.0% · part unlocked", "None"]);
});

// Fails if the start against the entry is rounded up, a real move reads as none, or the form's rounding reads as a choice the creator made.
test("the start against the entry is a whole percent, cut", () => {
  const start = (launch_price_quote: string) => risk(sale({ terms: { presale_price_quote: "1", launch_price_quote } }));
  assert.deepEqual(["1.1299", "1.9999", "2.5", "0.817", "0.991"].map((price) => start(price).text("launch")), ["+12%", "+99%", "+150%", "−18%", "−<1%"]);
  assert.deepEqual([start("0.997").text("launch"), start("0.997").level], ["Same price", "ok"]);
});
