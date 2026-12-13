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

// A share of zero: Snipers draws nothing, Top 10 says "0%". Not a choice made here -- Top 10 has
// its own path in `coinStatsOf` that answers zero, while Snipers, Insiders and Bundled go through
// the shared `share()`, and `shareText` returns null at or below zero. So the two already differ on
// Home, and this row inherits the behaviour of the family it belongs to.
//
// It is worth a decision rather than a quiet fix. The board draws zero snipers as "0.0%" and bands
// it clean, which is good news a reader would want; making it so means changing `shareText` for
// Insiders and Bundled on Home too. Pinned here so the next person sees the split rather than
// discovering it from a coin with no snipers.
test("a share of zero: Snipers draws no row, Top 10 says 0%", () => {
  assert.equal(row(panel({ ...CLEAN, sniperBps: 0 }), "Snipers"), undefined);
  assert.equal(row(panel({ ...CLEAN, top10Bps: 0 }), "Top 10"), "Top 100%Top 10 holders own less than 0.01%");
});

// The board's bands: clean under 3%, mixed under 8%, risky at or above. Each case sits on an edge,
// so a band that moves by one basis point changes a word here.
test("the sniper bands, on their edges", () => {
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 300 })), "Clean");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 301 })), "Mixed");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 800 })), "Mixed");
  assert.equal(verdict(panel({ ...CLEAN, sniperBps: 801 })), "Risky");
});

// The four the page answers, in the board's order, and nothing the board did not ask for. Insiders
// and Bundled ride the same frame block and are deliberately absent.
test("the panel draws the board's four and no row it did not ask for", () => {
  const doc = panel({ ...CLEAN, sniperBps: 250, insiderBps: 400, bundledBps: 600 });
  const labels = [...doc.querySelectorAll('[aria-labelledby="coin-checks"] dt')].map((one) => one.textContent);
  assert.deepEqual(labels, ["Top 10", "Dev", "Snipers", "Liq"]);
});
