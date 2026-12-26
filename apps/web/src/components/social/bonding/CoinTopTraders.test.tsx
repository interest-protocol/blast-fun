import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { HomeHoldersPage } from "@blast/core/web/contracts/coin-market.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { BuyerMetric, BuyerShare, TraderResults } from "#web/components/blast-ui/blocks/coin/TraderResults.tsx";

type Insights = NonNullable<HomeHoldersPage["insights"]>;
const through_ms = Date.UTC(2026, 11, 13, 12);
const buyers = { since_ms: Date.UTC(2026, 11, 13), wallets: 10, new_to_blast: 3 };
const callsign = "longest_name_1234567";
const trader = {
  actor: { type: "account", callsign, path: `/@${callsign}`, display_name: null, x_handle: null, avatar_url: null, verified: false },
  bought_usd: "12.00", sold_usd: "10.00", holding_usd: "0.00", pnl_usd: "-2.00",
} as const;

function paint(changes: Partial<Insights> = {}, hidden?: ReadonlySet<string> | null) {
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
  for (const hidden of [undefined, new Set([callsign])]) {
    const doc = paint({}, hidden);
    assert.equal(doc.querySelector("ol")!.nextElementSibling, null);
    assert.doesNotMatch(doc.body.textContent, /public traders|fully tracked|\$1\+ bought/i);
  }
  assert.doesNotMatch(paint({ public_traders: [] }).body.textContent, /public traders|fully tracked|\$1 bought/i);
});

// Fails if hidden balances cover another trader's public result, or leave the viewer's own one in sight.
test("hidden balances cover the viewer's own rows, by account and by wallet, and nobody else's", () => {
  const actor = (digit: string) => ({ type: "address", address: `0x${digit.repeat(64)}`, short: `0x${digit.repeat(4)}` }) as const;
  const traders = [trader, { ...trader, actor: actor("a") }, { ...trader, actor: actor("b") }];
  const own = ownKeys({ status: "ready", account: { callsign, wallets: [{ address: actor("a").address }] } });
  const rows = [...paint({ public_traders: traders }, own).querySelectorAll("li")];
  for (const row of rows.slice(0, 2)) {
    assert.equal(row.querySelector("strong")?.textContent, `Profit ${HIDDEN_AMOUNT}`);
    assert.equal(row.querySelector("[data-dir]"), null);
    assert.doesNotMatch(row.textContent, /\$|×/);
  }
  assert.match(rows[2]!.textContent, /Profit −\$2/);
  assert.match(rows[2]!.textContent, /0.83×/);
  // Until the account is read, any of them may be the viewer's.
  const unread = paint({ public_traders: traders }, ownKeys({ status: "loading", account: null })).querySelectorAll("li");
  for (const row of unread) assert.equal(row.querySelector("strong")?.textContent, `Profit ${HIDDEN_AMOUNT}`);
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
  // A check that did not load is not shown: once the read answers without a figure, no row.
  assert.equal(renderToStaticMarkup(<BuyerMetric data={null} settled />), "");
  assert.match(renderToStaticMarkup(<BuyerMetric data={null} />), /New to Blast.*Loading/, "while it reads, the row holds its place");
  assert.match(paint({ public_traders: [] }).body.textContent, /No ranked traders yet/);
  assert.ok(paint({ buyers_today: null }).querySelector("li"));
});

test("an unnamed wallet ranks beside named traders under its short address and opens its wallet page", () => {
  const address = `0x${"ad5e".padEnd(60, "0")}0606`;
  const wallet = { ...trader, actor: { type: "address", address, short: "0xad5e…0606" }, pnl_usd: "29.00" } as const;
  const doc = paint({ public_traders: [wallet, trader] });
  const links = [...doc.querySelectorAll("li a")];
  assert.deepEqual(links.map(link => link.getAttribute("href")), [`/wallet/${address}`, trader.actor.path]);
  assert.match(links[0]!.textContent, /0xad5e…0606/);
  assert.match(links[0]!.querySelector("strong")!.textContent, /Profit \+\$29/);
  assert.equal(links[0]!.querySelector("[title]")?.getAttribute("title"), address);
});

test("the viewer's own unnamed wallet reads as the viewer and still opens its wallet page", () => {
  const address = `0x${"b".repeat(64)}`;
  const wallet = { ...trader, actor: { type: "address", address, short: "0xbbbb…bbbb" } } as const;
  const data = { through_ms, buyers_today: buyers, public_traders: [wallet] };
  const doc = new JSDOM(renderToStaticMarkup(<TraderResults data={data} names={new Map([[address, "@kai"]])} />)).window.document;
  assert.match(doc.querySelector("li a")!.textContent, /@kai/);
  assert.equal(doc.querySelector("li a")?.getAttribute("href"), `/wallet/${address}`);
});
