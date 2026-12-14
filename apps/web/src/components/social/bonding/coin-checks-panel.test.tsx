import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { ChecksPanel } from "./CoinPageParts.tsx";
import { coinStatsOf, type TraderHealth } from "#web/components/social/app-home/trader-stats.ts";

const LIQUIDITY = { text: "$11K", label: "Pool liquidity", usd: 11_000 } as const;

function panel(health: TraderHealth) {
  const stats = coinStatsOf({ pro_traders: undefined }, { window: "24h", health, liquidity: LIQUIDITY });
  return new JSDOM(renderToStaticMarkup(<ChecksPanel stats={stats} />)).window.document;
}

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
