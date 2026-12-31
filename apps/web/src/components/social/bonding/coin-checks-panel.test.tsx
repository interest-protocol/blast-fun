import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { ChecksPanel } from "./CoinPageParts.tsx";
import { coinChecks, dockVerdict, judgedChecks, riskFacts, shownVerdict, SUPPLY_NOTE, type CheckStats } from "./coin-risk.ts";
import { CheckVerdict, type CheckVerdictView } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { LinkedCheckRow } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { bundleFact, type LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { evidenceFixture, LINKED_READS, LINKED_UNITS, presaleNoHistoryFixture } from "#web/components/blast-ui/blocks/coin/linked-holders.example-data.ts";
import type { CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { coinStatsOf, type TraderHealth } from "#web/components/social/app-home/trader-stats.ts";

const LIQUIDITY = { text: "$11K", label: "Pool liquidity", usd: 11_000 } as const;

function panel(health: TraderHealth, largest?: CoinStat) {
  const stats: CheckStats = { ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health, liquidity: LIQUIDITY }), ...(largest && { largest }) };
  return new JSDOM(renderToStaticMarkup(<ChecksPanel stats={stats} />)).window.document;
}

const largest = (bps: number): CoinStat => ({ text: `${Math.floor(bps / 100)}%`, value: bps, say: `The largest holder owns ${Math.floor(bps / 100)}%` });

const row = (doc: Document, label: string) =>
  [...doc.querySelectorAll('[aria-labelledby="coin-checks"] dt')].find((one) => one.textContent === label)?.parentElement?.textContent;

/** A figure's parts, and the pieces of each part that may not be cut. */
const parts = (doc: Document) => [...doc.querySelectorAll('[data-check="dev"] dd > span:first-child > span')].map((part) => [...part.children].map((piece) => piece.textContent));
const badge = (doc: Document) => doc.querySelector('[aria-labelledby="coin-checks"] [data-state]')?.textContent;
const verdict = badge;

const CLEAN: TraderHealth = { top10Bps: 100, devBps: 10, devSold: false };

// The board's third check (note n1). It is drawn from the coin's own live frame, which has always
// carried `health.sniper_bps` -- the page's decoder used to take six fields out of that frame and
// drop the block it sits in.
test("Snipers draws its share, and draws no row at all without one", () => {
  assert.equal(row(panel({ ...CLEAN, sniperBps: 250 }), "Snipers"), "Snipers2.5%Snipers hold 2.5%");
  assert.equal(row(panel(CLEAN), "Snipers"), undefined, "no figure is no row, not a dash");
});

// A share of zero is a figure, on every row that carries one. Zero snipers is good news a trader
// wants to see and the board bands it clean; a blank reads as "we do not know", which is a
// different and worse claim than "none". Home's Insiders and From sniper answer it the same way now,
// because one figure should not mean two things in two places.
//
// A *floored* zero is a different question and is not this one: the holders read floors a share,
// so 0 there means "under 0.01%", and the tape says so before it asks `shareText`.
test("a share of zero is drawn, not left blank", () => {
  assert.equal(row(panel({ ...CLEAN, sniperBps: 0 }), "Snipers"), "Snipers0%Snipers hold 0%");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 0 })), "Low risk");
  assert.equal(row(panel({ ...CLEAN, top10Bps: 0 }), "Top 10"), "Top 100%Top 10 holders own less than 0.01%");
});

// Jose asked for both at a glance. Top 25 has no band on the board, so however high it runs it only informs.
test("Top 25 sits under Top 10, keeps its line without a figure, and never moves the verdict", () => {
  const drawn = (top25: CoinStat) => {
    const stats: CheckStats = { ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health: CLEAN, liquidity: LIQUIDITY }), top25 };
    return new JSDOM(renderToStaticMarkup(<ChecksPanel stats={stats} />)).window.document;
  };
  const doc = drawn({ text: "62%", value: 6_200, say: "Top 25 holders own 62%" });
  assert.equal(doc.querySelector('[data-check="top10"] [data-top25]')?.textContent, "Top 2562%Top 25 holders own 62%");
  assert.equal(verdict(doc), "Low risk");
  const waiting = drawn({ text: "", value: 0, none: true, say: "No Top 25 share for this coin yet" });
  assert.equal(waiting.querySelector("[data-top25]")?.textContent, "Top 25—No Top 25 share for this coin yet");
});

// The board's bands: low under 3%, medium under 8%, high at or above. Each case sits on an edge,
// so a band that moves by one basis point changes a word here.
test("the sniper bands, on their edges", () => {
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 299 })), "Low risk");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 300 })), "Medium risk");
  assert.equal(badge(panel({ ...CLEAN, sniperBps: 300 })), "Medium risk");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 799 })), "Medium risk");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 800 })), "High risk");
});

// The four the page answers, in the board's order, and nothing the board did not ask for. Insiders
// and From sniper ride the same frame block and are deliberately absent.
test("the panel draws the board's four and no row it did not ask for", () => {
  const doc = panel({ ...CLEAN, sniperBps: 250, insiderBps: 400, bundledBps: 600 });
  const labels = [...doc.querySelectorAll('[aria-labelledby="coin-checks"] dt')].map((one) => one.textContent);
  assert.deepEqual(labels, ["Top 10", "Dev", "Snipers", "Liq"]);
});

test("top ten and creator concentration use the board's exclusive bounds", () => {
  assert.equal(verdict(panel({ ...CLEAN, top10Bps: 2499, devBps: 499 })), "Low risk");
  for (const health of [{ top10Bps: 2500 }, { devBps: 500 }]) assert.equal(verdict(panel({ ...CLEAN, ...health })), "Medium risk");
  for (const health of [{ top10Bps: 4000 }, { devBps: 1200 }]) assert.equal(verdict(panel({ ...CLEAN, ...health })), "High risk");
});

// Jose, 2026-12-19: a largest holder above 10% of supply is High; Medium from 5%.
test("the largest holder sits after Top 10 and counts toward the verdict: Medium from 5%, High above 10%", () => {
  const doc = panel(CLEAN, largest(499));
  const labels = [...doc.querySelectorAll('[aria-labelledby="coin-checks"] dt')].map((one) => one.textContent);
  assert.deepEqual(labels, ["Top 10", "Largest holder", "Dev", "Liq"]);
  assert.equal(verdict(doc), "Low risk");
  assert.equal(verdict(panel(CLEAN, largest(500))), "Medium risk");
  assert.equal(verdict(panel(CLEAN, largest(1_000))), "Medium risk");
  assert.equal(verdict(panel(CLEAN, largest(1_001))), "High risk");
});

// A check nobody could answer is not shown (Jose's risk rules): no "No dev wallet", no dash. The
// level comes from the checks that measured something.
test("a coin with no dev wallet draws no Dev row and is judged on the rest", () => {
  const doc = panel({ top10Bps: 100, noDev: true });
  assert.equal(row(doc, "Dev"), undefined);
  assert.equal(verdict(doc), "Low risk");
});

test("a check with no holder data draws no row and adds no band", () => {
  const doc = panel({ top10Missing: true, devBps: 10, devSold: false }, { text: "", value: 0, none: true, say: "No holder data for this coin yet" });
  assert.equal(row(doc, "Top 10"), undefined);
  assert.equal(row(doc, "Largest holder"), undefined);
  assert.equal(verdict(doc), "Low risk");
});

// HEAR, 2026-12-19: the launcher bought 79.8%, sold 45% and still held 34.8%, and the row said only
// "Sold". The row reads holding first, then selling, and breaks only between the two.
// The dot itself is drawn by the stylesheet: as text it was cut off wherever the second part starts a line.
test("a two-part Dev figure breaks only at its dot", () => {
  const stats: CheckStats = { top10: { text: "1.0%", value: 100, say: "" }, dev: { text: "Holds 34.8% · sold", value: 3_480, say: "The dev holds 34.8% and has sold" } };
  const doc = new JSDOM(renderToStaticMarkup(<ChecksPanel stats={stats} />)).window.document;
  assert.equal(row(doc, "Dev"), "DevHolds 34.8% soldThe dev holds 34.8% and has sold");
  assert.deepEqual(parts(doc), [["Holds 34.8%"], ["sold"]]);
  assert.equal(badge(doc), "High risk");
});

// Fable review of #1159: "· sold 100% of buy" as one unbreakable run overflows a half-width cell at 320.
test("the selling part may also break before \"of buy\"", () => {
  const stats: CheckStats = { dev: { text: "Holds 0% · sold 100% of buy", value: 0, sellPercent: 100, sold: true, say: "" } };
  const doc = new JSDOM(renderToStaticMarkup(<ChecksPanel stats={stats} />)).window.document;
  assert.deepEqual(parts(doc), [["Holds 0%"], ["sold 100%", "of buy"]]);
  assert.equal(badge(doc), "High risk");
});

// BCAT, 2026-12-19: a row that came without its trader stats drew "Low risk" on Largest alone, then
// High once the dev's sale arrived. Until Top 10 and Dev are read only High may show.
test("no level short of High while Top 10 or Dev is unread", () => {
  const stats: CheckStats = { largest: largest(300), unread: true };
  assert.equal(shownVerdict(coinChecks(stats), undefined), null);
  assert.equal(shownVerdict(coinChecks({ ...stats, largest: largest(1_600) }), undefined), "risk");
  assert.equal(shownVerdict(coinChecks({ largest: largest(300) }), undefined), "ok");
});

// The chip beside Buy and the card's badge are one decision (`shownVerdict`), so they never differ.
test("the level beside Buy waits for the linked read as the card does", () => {
  const stats: CheckStats = { top10: { text: "38%", value: 3_893, say: "" }, largest: largest(800) };
  const checks = coinChecks(stats);
  assert.equal(shownVerdict(checks, "loading"), null);
  assert.equal(shownVerdict(checks, "failed"), null, "a failed read hides anything short of High");
  assert.equal(shownVerdict(checks, undefined), "watch");
  assert.equal(shownVerdict(coinChecks({ ...stats, largest: largest(1_600) }), "failed"), "risk");
});

// The bar starts the linked read itself. Until it answers, a level short of High could still be
// overturned, so the bar waits, and with no level it keeps the space without drawing a chip.
test("before the linked read the bar says only High, and with no level it draws no chip", () => {
  const medium = coinChecks({ top10: { text: "38%", value: 3_893, say: "" } });
  const high = coinChecks({ top10: { text: "41%", value: 4_100, say: "" } });
  for (const linked of [undefined, "loading"] as const) {
    assert.equal(dockVerdict(medium, linked), null);
    assert.equal(dockVerdict(high, linked), "risk");
  }
  assert.equal(dockVerdict(medium, "ok"), "watch");
  assert.equal(dockVerdict(medium, "none"), "watch", "a sale with no wallet history has answered, so nothing waits on it");
  const unreadRow = (bundle: "ok" | "risk") => dockVerdict(judgedChecks({ unread: true }, bundle).checks, bundle);
  assert.equal(unreadRow("risk"), "risk", "a High bundle counts when the coin's row could not be read");
  assert.equal(unreadRow("ok"), null, "a clean bundle alone is no Low");
  const pending = new JSDOM(renderToStaticMarkup(<CheckVerdict verdict="pending" />)).window.document.querySelector("[data-check-verdict]");
  assert.equal(pending?.textContent, "", "the room is held empty, with no dash");
  assert.equal(pending?.getAttribute("aria-hidden"), "true");
  assert.ok(pending?.firstElementChild, "a quiet skeleton fills the room, so it reads as loading and not as a button");
});

const chip = (verdict: CheckVerdictView, read: LinksRead) => new JSDOM(renderToStaticMarkup(
  <CheckVerdict verdict={verdict} linked={{ read, units: LINKED_UNITS, open: false, onOpenChange: () => undefined }} />,
)).window.document.querySelector("button[data-check-verdict]");

const DEV_NOTE = "The wallet that owns this coin\u2019s creator fees now";

test("the chip says Risk over one level, and speaks each check as a short fact", () => {
  const stats: CheckStats = {
    top10: { text: "24%", value: 2_400, say: "" }, largest: largest(1_800), dev: { text: "Holds 34.8% · sold", value: 3_480, say: "" },
    snipers: { text: "", value: 0, say: "", none: true }, liq: { text: "$9K", value: 9_000, say: "" },
  };
  const checks = riskFacts(coinChecks(stats));
  assert.deepEqual(checks, [
    { label: "Top 10", value: "24%", state: "ok", note: SUPPLY_NOTE }, { label: "Largest holder", value: "18%", state: "risk" }, { label: "Dev", value: "Holds 34.8% · sold", state: "risk", note: DEV_NOTE },
  ], "checks with no figure are left out, and so is Liq, which has no band");
  assert.deepEqual(riskFacts(coinChecks({ snipers: { text: "0%", value: 0, say: "Snipers hold 0%" } })), [{ label: "Snipers", value: "0%", state: "ok" }], "a measured zero is an answer, so it is listed");
  const button = chip({ state: "risk", checks }, LINKED_READS.none);
  assert.deepEqual([...button!.children].map((line) => line.textContent), ["Risk", "High"]);
  assert.equal(button?.getAttribute("data-state"), "risk");
  assert.equal(button?.getAttribute("aria-label"), "Risk high. Largest holder 18%, high. Dev Holds 34.8%, sold, high. Top 10 24%, low. Bundle None found, low.", "each check says its own level, so the reason is not told by colour alone");
  assert.match(chip({ state: "watch", checks: [] }, LINKED_READS.small)?.getAttribute("aria-label") ?? "", /^Risk medium\. Bundle Yes, 5\.7%, medium\.$/);
  assert.equal(chip({ state: "risk", checks: [] }, LINKED_READS.loading)?.getAttribute("aria-label"), "Risk high.", "Bundle is not said before it is known");
});

test("without a level the chip draws a skeleton or says Unrated, and speaks why with the checks it has", () => {
  const checking = chip({ state: "checking", checks: [{ label: "Largest holder", value: "4.8%", state: "ok" }] }, LINKED_READS.none);
  assert.equal(checking?.firstElementChild?.textContent, "Risk");
  assert.equal(checking?.lastElementChild?.firstElementChild?.getAttribute("aria-hidden"), "true", "a skeleton stands where the level comes");
  assert.equal(checking?.getAttribute("aria-label"), "Risk checking. Still reading who holds this coin. Largest holder 4.8%, low. Bundle None found, low.");
  const unrated = chip({ state: "unrated", checks: [] }, LINKED_READS.failed);
  assert.equal(unrated?.lastElementChild?.textContent, "Unrated");
  assert.equal(unrated?.getAttribute("aria-label"), "Risk unrated. Not enough data to rate this coin yet.");
});

test("the header names the level beside the three checks, so a High that none of them sets is still said", () => {
  // Reviewed at bd8da8378: a $500 pool is High, and Dev, Top 10 and Bundle alone were all green.
  const { checks, level } = judgedChecks({
    top10: { text: "15%", value: 1_500, say: "" }, dev: { text: "Holds 1.2%", value: 120, say: "" }, liq: { text: "$500", value: 500, say: "" },
  }, "ok");
  const header = (state: CheckVerdictView["state"], facts: CheckVerdictView["checks"]) => {
    const row = new JSDOM(renderToStaticMarkup(<CheckVerdict inHeader verdict={{ state, checks: facts }} linked={{ read: LINKED_READS.none, units: LINKED_UNITS, open: false, onOpenChange: () => undefined }} />)).window.document.querySelector("button[data-check-verdict]")!;
    return { said: row.getAttribute("aria-label"), marks: [...row.children].map((mark) => [mark.textContent, mark.getAttribute("data-state")]) };
  };
  const { marks, said } = header(level!, riskFacts(checks));
  assert.deepEqual(marks, [["Risk High", "risk"], ["Dev 1.2%", "ok"], ["Top 10 15%", "ok"], ["Bundle None", "ok"]]);
  assert.match(said!, /^Risk high\. Liq(uidity)? \$500, high\./, "the check that set it comes first");
  assert.deepEqual(header("unrated", []).marks[0], ["Risk —", "none"]);
});

test("Bundle answers Yes with its share or None found; a read that failed or has not answered is left out, never No", () => {
  assert.deepEqual(bundleFact(LINKED_READS.small), { label: "Bundle", value: "Yes · 5.7%", state: "watch" });
  assert.deepEqual(bundleFact(LINKED_READS.none), { label: "Bundle", value: "None found", state: "ok" });
  for (const read of [LINKED_READS.failed, LINKED_READS.uncovered, LINKED_READS.loading]) assert.equal(bundleFact(read), null);
  assert.equal(bundleFact({ ...LINKED_READS.none, links: presaleNoHistoryFixture() }), null, "no history is nothing to judge");
  for (const pending of [40, 0]) assert.equal(bundleFact({ ...LINKED_READS.none, links: evidenceFixture({ groups: [], pending }) }), null, "history not read, or read only in part");
});

test("the Bundle row stays with a neutral answer while wallets are read only in part, and goes when there is nothing to judge", () => {
  const drawn = (links: CoinLinks) => new JSDOM(renderToStaticMarkup(<LinkedCheckRow read={{ ...LINKED_READS.none, links }} units={LINKED_UNITS} />)).window.document.querySelector("[data-state]");
  const partly = drawn(evidenceFixture({ groups: [] }))!;
  assert.equal(partly.getAttribute("data-state"), "none");
  assert.equal(partly.querySelector("button")!.getAttribute("aria-label"), "None so far. May miss links. Open the map");
  assert.match(drawn(evidenceFixture({ groups: [], pending: 40 }))!.querySelector("button")!.getAttribute("aria-label")!, /^No answer yet\. 40 of 80 wallets read/);
  assert.equal(drawn(LINKED_READS.none.links)!.getAttribute("data-state"), "ok");
  assert.equal(drawn(presaleNoHistoryFixture()), null);
});

test("the Bundle row takes None found back once its refresh failed or the answer is old, and keeps a group it found", () => {
  const drawn = (read: Partial<LinksRead>) => new JSDOM(renderToStaticMarkup(<LinkedCheckRow read={{ ...LINKED_READS.none, ...read }} units={LINKED_UNITS} />)).window.document.querySelector("[data-state]")!;
  assert.match(drawn({}).textContent!, /None found/);
  for (const old of [{ failed: true }, { expired: true }]) {
    const row = drawn(old);
    assert.equal(row.getAttribute("data-state"), "none");
    assert.equal(row.textContent, "Bundle—last check is out of date");
    assert.equal(row.querySelector("button")!.getAttribute("aria-label"), "No answer yet. last check is out of date. Open the map");
    assert.match(drawn({ ...old, links: LINKED_READS.small.links }).textContent!, /Yes · 5\.7%/);
  }
});

// Top 10 that leaves out service wallets says so in its label, and the label explains which; without
// the read's flag the row reads exactly as before.
test("Top 10's label states that service wallets are left out only when the read says so", () => {
  const ruled = panel({ ...CLEAN, top10Bps: 2_200, top10ExcludesServices: true });
  assert.equal(row(ruled, "Top 10 excl. services"), "Top 10 excl. services22%Top 10 holders own 22%, service wallets left out");
  assert.match(ruled.querySelector('[data-check="top10"] dt [aria-label]')?.getAttribute("aria-label") ?? "", /leaving out Blast, burn, router, exchange, bridge, gas station/);
  const outside = panel({ ...CLEAN, top10Bps: 2_200, top10ExcludesServices: true }, { ...largest(900), excludesServices: true });
  assert.equal(outside.querySelector('[data-check="largest"] dt')?.textContent, "Largest excl. services");
  assert.equal(panel(CLEAN, largest(900)).querySelector('[data-check="largest"] dt')?.textContent, "Largest holder");
  assert.equal(row(panel({ ...CLEAN, top10Bps: 2_200 }), "Top 10"), "Top 1022%Top 10 holders own 22%");
});

test("the graduation split and Extreme risk render without a holder response", () => {
  const warning = { label: "Starting price", value: "538K% above default", state: "extreme" } as const;
  const gap = { label: "Est. price change", value: "−99.87%", state: "extreme" } as const;
  const burns = [{ label: "Burn per sale", value: "2%" }];
  const curve = {
    warning, start: warning, gap, burns, facts: [warning, gap, ...burns], virtual: "1.9M",
    exact: { virtual: "1,899,999", raised: undefined, target: undefined },
    raised: "144.13", target: "1,000", quote: "SUI", incomplete: false,
    allocations: [{ id: "Pool", name: "Pool", tokens: "10%", quote: "98.5%" }],
  };
  const doc = new JSDOM(renderToStaticMarkup(<ChecksPanel stats={{ curve, unread: true }} />)).window.document;
  assert.equal(verdict(doc), "Extreme risk");
  assert.equal(doc.querySelector("[data-check-verdict]"), null);
  assert.match(doc.querySelector("details")!.textContent!, /Burn per sale2%/);
  const summary = doc.querySelector("details > summary")!;
  assert.match(summary.textContent!, /At graduation/);
  assert.match(summary.textContent!, /Starting price.*538K% above default/);
  assert.match(summary.textContent!, /−99.87%/);
  assert.ok(summary.querySelector("[data-ui-chevron]"));
  assert.equal(doc.querySelector('button[aria-label*="1,899,999 SUI"]')?.textContent, "Starting price");
  assert.match(doc.querySelector("details")!.textContent!, /Raised144.13Goal1,000/);
  assert.doesNotMatch(doc.querySelector("details")!.textContent!, /doesn’t count toward the goal/);
  assert.doesNotMatch(doc.querySelector("details")!.textContent!, /virtual|÷/i);
  assert.equal(doc.querySelector("tbody tr")!.textContent, "Pool10%98.5%");
  const close = { ...curve, raised: "6.9M", target: "6.9M", remaining: "3K" };
  const page = renderToStaticMarkup(<ChecksPanel stats={{ curve: close, unread: true }} />);
  assert.match(page, /3K SUI left to raise/);
});

test("a wallet payout that sets Medium is visible before expanding the price estimate", () => {
  const warning = { label: "Funds to wallets", value: "5%", state: "watch" } as const;
  const gap = { label: "Est. price change", value: "−28.99%", state: "watch" } as const;
  const curve = {
    warning, gap, burns: [], facts: [warning, gap], virtual: "4.24M", raised: "8.42M", target: "20M",
    quote: "ONE", incomplete: false, allocations: [],
  };
  const doc = new JSDOM(renderToStaticMarkup(<ChecksPanel stats={{ curve }} />)).window.document;
  assert.equal(verdict(doc), "Medium risk");
  const summary = doc.querySelector("details:not([open]) > summary")!;
  assert.match(summary.textContent!, /Funds to wallets.*5%.*Est. price change.*−28.99%/);
  assert.equal(summary.querySelector('[data-state="watch"]:last-child strong')?.textContent, "−28.99%");
});

test("the summary shows the price change in its own band, and the market caps only inside", () => {
  const warning = { label: "Supply to one wallet", value: "69%", state: "extreme" } as const;
  const curve = {
    warning, gap: { label: "Est. price change", value: "−10%" }, caps: { end: "$15K", open: "$13.5K" }, burns: [], facts: [warning], virtual: "600",
    raised: "144", target: "1,700", quote: "SUI", incomplete: false, allocations: [],
  };
  const panelOf = (stats: CheckStats) => new JSDOM(renderToStaticMarkup(<ChecksPanel stats={stats} />)).window.document.querySelector("details")!;
  const summary = (stats: CheckStats) => panelOf(stats).querySelector("summary")!;
  assert.match(panelOf({ curve }).textContent!, /market cap.*\$15K.*\$13\.5K/i);
  const split = summary({ curve });
  assert.equal(split.querySelector('[data-state="extreme"] strong')?.textContent, "69%");
  assert.match(split.textContent!, /Est\. price change −10%/);
  assert.doesNotMatch(split.textContent!, /market cap|\$1[35]/i);
  const gap = { label: "Est. price change", value: "−60%", state: "risk" } as const;
  const severe = summary({ curve: { ...curve, gap } });
  assert.equal(severe.querySelector('[data-state="risk"] strong')?.textContent, "−60%");
});
