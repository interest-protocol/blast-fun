import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { BuyerShare, TraderResults } from "#web/components/blast-ui/blocks/coin/TraderResults.tsx";

type Insights = NonNullable<HomeHoldersPage["insights"]>;
const through_ms = Date.UTC(2026, 11, 13, 12);
const buyers = { since_ms: Date.UTC(2026, 11, 13), wallets: 10, new_to_blast: 3 };
const callsign = "longest_name_1234567";
const trader = {
  actor: { type: "account", callsign, path: `/@${callsign}`, display_name: null, x_handle: null, avatar_url: null, verified: false },
  bought_usd: "12.00", sold_usd: "10.00", holding_usd: "0.00", pnl_usd: "-2.00",
} as const;

function paint(changes: Partial<Insights> = {}, hidden = false) {
  const data = { through_ms, buyers_today: buyers, public_traders: [trader], ...changes };
  return new JSDOM(renderToStaticMarkup(<TraderResults data={data} hidden={hidden} />)).window.document;
}

test("a complete exit retains its profile, signed profit and return multiple", () => {
  const doc = paint();
  assert.equal(doc.querySelector("li a")?.getAttribute("href"), trader.actor.path);
  assert.match(doc.querySelector("li strong")!.textContent, /Profit −\$2/);
  assert.match(doc.body.textContent, /0.83×/);
  assert.doesNotMatch(doc.body.textContent, /New to Blast|indexed|UTC|Buyers/);
});

test("Top Traders ends at the last trader without an eligibility footer", () => {
  for (const hidden of [false, true]) {
    const doc = paint({}, hidden);
    assert.equal(doc.querySelector("ol")!.nextElementSibling, null);
    assert.doesNotMatch(doc.body.textContent, /public traders|fully tracked|\$1\+ bought/i);
  }
  assert.doesNotMatch(paint({ public_traders: [] }).body.textContent, /public traders|fully tracked|\$1 bought/i);
});

test("hidden amounts suppress values, direction and sign on every line", () => {
  const doc = paint({}, true);
  assert.equal(doc.querySelector("[data-dir]"), null);
  assert.equal(doc.querySelector("li strong")?.textContent, `Profit ${HIDDEN_AMOUNT}`);
  assert.doesNotMatch(doc.querySelector("li")!.textContent, /\$|×/);
});

test("Checks reports the buyer share independently of the ranking", () => {
  function share(buyers_today: Insights["buyers_today"]) {
    const data = { through_ms, buyers_today, public_traders: null };
    return renderToStaticMarkup(<BuyerShare data={data} />);
  }
  assert.match(share(buyers), /30%/);
  assert.match(share({ ...buyers, new_to_blast: 0 }), />0%/);
  assert.match(share(null), /Unavailable/);
  assert.match(share({ ...buyers, wallets: 0, new_to_blast: 0 }), /No buyers today/);
  assert.match(paint({ public_traders: [] }).body.textContent, /No ranked traders yet/);
  assert.ok(paint({ buyers_today: null }).querySelector("li"));
});
