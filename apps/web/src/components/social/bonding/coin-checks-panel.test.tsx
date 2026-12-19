import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { ChecksPanel } from "./CoinPageParts.tsx";
import { coinChecks, dockVerdict, shownVerdict, type CheckStats } from "./coin-risk.ts";
import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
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

const verdict = (doc: Document) => doc.querySelector('[aria-labelledby="coin-checks"] [data-state]')?.textContent;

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
// different and worse claim than "none". Home's Insiders and Bundled answer it the same way now,
// because one figure should not mean two things in two places.
//
// A *floored* zero is a different question and is not this one: the holders read floors a share,
// so 0 there means "under 0.01%", and the tape says so before it asks `shareText`.
test("a share of zero is drawn, not left blank", () => {
  assert.equal(row(panel({ ...CLEAN, sniperBps: 0 }), "Snipers"), "Snipers0%Snipers hold 0%");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 0 })), "Clean");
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
  assert.equal(verdict(doc), "Clean");
  const waiting = drawn({ text: "", value: 0, none: true, say: "No Top 25 share for this coin yet" });
  assert.equal(waiting.querySelector("[data-top25]")?.textContent, "Top 25—No Top 25 share for this coin yet");
});

// The board's bands: clean under 3%, mixed under 8%, risky at or above. Each case sits on an edge,
// so a band that moves by one basis point changes a word here.
test("the sniper bands, on their edges", () => {
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 299 })), "Clean");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 300 })), "Mixed");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 799 })), "Mixed");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 800 })), "Risky");
});

// The four the page answers, in the board's order, and nothing the board did not ask for. Insiders
// and Bundled ride the same frame block and are deliberately absent.
test("the panel draws the board's four and no row it did not ask for", () => {
  const doc = panel({ ...CLEAN, sniperBps: 250, insiderBps: 400, bundledBps: 600 });
  const labels = [...doc.querySelectorAll('[aria-labelledby="coin-checks"] dt')].map((one) => one.textContent);
  assert.deepEqual(labels, ["Top 10", "Dev", "Snipers", "Liq"]);
});

test("top ten and creator concentration use the board's exclusive bounds", () => {
  assert.equal(verdict(panel({ ...CLEAN, top10Bps: 2499, devBps: 499 })), "Clean");
  for (const health of [{ top10Bps: 2500 }, { devBps: 500 }]) assert.equal(verdict(panel({ ...CLEAN, ...health })), "Mixed");
  for (const health of [{ top10Bps: 4000 }, { devBps: 1200 }]) assert.equal(verdict(panel({ ...CLEAN, ...health })), "Risky");
});

// Item 3 of the Popular gap plan: one wallet is the smallest group there is, so the largest holder
// takes the possibly-linked row's bands -- clean under 5%, mixed under 15%, risky at or above.
test("the largest holder sits after Top 10 and counts toward the verdict on the linked bands", () => {
  const doc = panel(CLEAN, largest(499));
  const labels = [...doc.querySelectorAll('[aria-labelledby="coin-checks"] dt')].map((one) => one.textContent);
  assert.deepEqual(labels, ["Top 10", "Largest holder", "Dev", "Liq"]);
  assert.equal(verdict(doc), "Clean");
  assert.equal(verdict(panel(CLEAN, largest(500))), "Mixed");
  assert.equal(verdict(panel(CLEAN, largest(1_499))), "Mixed");
  assert.equal(verdict(panel(CLEAN, largest(1_500))), "Risky");
  assert.equal(doc.querySelector('[aria-labelledby="coin-checks"] [role="group"]')?.getAttribute("aria-label"), "Clean on top 10, largest holder and dev");
});

// A sale's coin has no launcher. That is a fact about the coin, so the row says it in words, and a
// fact is not a band: the verdict is drawn from the checks that measured something.
test("a coin with no dev wallet says so in the Dev row and is judged on the rest", () => {
  const doc = panel({ top10Bps: 100, noDev: true });
  assert.equal(row(doc, "Dev"), "DevNo dev walletNo dev wallet: this coin was not launched on a Blast curve");
  assert.equal(doc.querySelector('[data-check="dev"]')?.getAttribute("data-state"), "none");
  assert.equal(verdict(doc), "Clean");
});

test("a check with no holder data draws a dash and its reason, and adds no band", () => {
  const doc = panel({ top10Missing: true, devBps: 10, devSold: false }, { text: "", value: 0, none: true, say: "No holder data for this coin yet" });
  assert.equal(row(doc, "Top 10"), "Top 10\u2014No Top 10 share for this coin yet");
  assert.equal(row(doc, "Largest holder"), "Largest holder\u2014No holder data for this coin yet");
  assert.equal(doc.querySelector('[aria-labelledby="coin-checks"] [role="group"]')?.getAttribute("aria-label"), "Clean on dev");
});

// The word beside Buy and the card's badge are one decision (`shownVerdict`), so they never differ.
test("the verdict beside Buy waits for the linked read as the card does, and names its checks", () => {
  const stats: CheckStats = { top10: { text: "38%", value: 3_893, say: "" }, largest: largest(1_488) };
  const checks = coinChecks(stats);
  assert.equal(shownVerdict(checks, "loading"), null);
  assert.equal(shownVerdict(checks, "failed"), null, "a failed read hides anything short of Risky");
  assert.deepEqual(shownVerdict(checks, undefined), { state: "watch", word: "Mixed", spoken: "Mixed on top 10 and largest holder" });
  const risky = coinChecks({ ...stats, largest: largest(1_600) });
  assert.equal(shownVerdict(risky, "failed")?.spoken, "Risky on top 10 and largest holder; possibly linked wallets unavailable");
  const html = renderToStaticMarkup(<CheckVerdict verdict={shownVerdict(checks, undefined)} />);
  const button = new JSDOM(html).window.document.querySelector("button[data-check-verdict]");
  assert.equal(button?.textContent, "Mixed");
  assert.equal(button?.getAttribute("data-state"), "watch");
  assert.equal(button?.getAttribute("aria-label"), "Checks: Mixed on top 10 and largest holder");
});

// The bar starts the linked read itself. Until it answers, a word short of Risky could still be
// overturned, so the bar waits, and with no word it draws no chip: Buy and Sell take the row.
test("before the linked read the bar says only Risky, and with no verdict it draws no chip", () => {
  const mixed = coinChecks({ top10: { text: "38%", value: 3_893, say: "" } });
  assert.equal(dockVerdict(mixed, undefined), null);
  assert.equal(dockVerdict(mixed, "loading"), null);
  assert.equal(dockVerdict(mixed, "ok")?.word, "Mixed");
  assert.equal(dockVerdict(coinChecks({ top10: { text: "41%", value: 4_100, say: "" } }), undefined)?.word, "Risky");
  assert.equal(renderToStaticMarkup(<CheckVerdict verdict={null} />), "");
  // A Risky coin says so while the read is still in flight; anything milder waits for it.
  assert.equal(dockVerdict(coinChecks({ top10: { text: "41%", value: 4_100, say: "" } }), "loading")?.word, "Risky");
  const pending = new JSDOM(renderToStaticMarkup(<CheckVerdict verdict="pending" />)).window.document.querySelector("[data-check-verdict]");
  assert.equal(pending?.textContent, "", "the room is held empty, with no dash");
  assert.equal(pending?.getAttribute("aria-hidden"), "true");
  assert.ok(pending?.firstElementChild, "a quiet skeleton fills the room, so it reads as loading and not as a button");
});

test("a Mixed or Risky chip names the check that made it so; Clean names none", () => {
  const top10 = { text: "41%", value: 4_100, say: "" };
  const devSold = { text: "Sold", value: 0, say: "", sold: true as const };
  assert.equal(dockVerdict(coinChecks({ top10 }), "ok")?.cause, "Top 10");
  assert.equal(dockVerdict(coinChecks({ top10, dev: devSold }), "ok")?.cause, "Top 10 +1");
  const linkedRisk = coinChecks({ top10: { text: "10%", value: 1_000, say: "" } }, [{ name: "possibly linked wallets", state: "risk" }]);
  assert.equal(dockVerdict(linkedRisk, "risk")?.cause, "Linked");
  assert.equal(dockVerdict(coinChecks({ top10: { text: "10%", value: 1_000, say: "" } }), "ok")?.cause, null);
  const chip = new JSDOM(renderToStaticMarkup(<CheckVerdict verdict={{ state: "risk", word: "Risky", spoken: "Risky on top 10", cause: "Top 10" }} />)).window.document;
  assert.equal(chip.querySelector("[data-check-verdict]")?.textContent, "RiskyTop 10");
});

// Top 10 that leaves out service wallets says so in its label, and the label explains which; without
// the read's flag the row reads exactly as before.
test("Top 10's label states that service wallets are left out only when the read says so", () => {
  const ruled = panel({ ...CLEAN, top10Bps: 2_200, top10ExcludesServices: true });
  assert.equal(row(ruled, "Top 10 excl. service wallets"), "Top 10 excl. service wallets22%Top 10 holders own 22%, service wallets left out");
  assert.match(ruled.querySelector('[data-check="top10"] dt [aria-label]')?.getAttribute("aria-label") ?? "", /leaving out Blast, burn, router, exchange, bridge, gas station/);
  const outside = panel({ ...CLEAN, top10Bps: 2_200, top10ExcludesServices: true }, { ...largest(900), excludesServices: true });
  assert.equal(outside.querySelector('[data-check="largest"] dt')?.textContent, "Largest excl. service wallets");
  assert.equal(panel(CLEAN, largest(900)).querySelector('[data-check="largest"] dt')?.textContent, "Largest holder");
  assert.equal(row(panel({ ...CLEAN, top10Bps: 2_200 }), "Top 10"), "Top 1022%Top 10 holders own 22%");
});
