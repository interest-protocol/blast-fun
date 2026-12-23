import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { ShellActionsProvider } from "#web/components/blast-ui/shell-actions.tsx";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleView } from "./SaleView";

const KSTL = fixtureDetail("kstl");
const classes = (html: string) => html.replace(/class="([^"]*)"/g, (_, names: string) => `class="${[...new Set(names.split(" "))].join(" ")}"`);
const page = (signedIn: boolean, detail = KSTL) => {
  const client = createTestQueryClient();
  const html = classes(renderToStaticMarkup(withQueryClient(client,
    <ShellActionsProvider><SocialViewerProvider signedIn={signedIn}>
      <SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />
    </SocialViewerProvider></ShellActionsProvider>,
  )));
  client.clear();
  return html;
};

test("a traded presale's header matches a coin page: recent coins as tabs, a shortened address, the named dev last", (t) => {
  process.env.NEXT_PUBLIC_BLAST_COIN_NAMES = "1";
  t.after(() => { delete process.env.NEXT_PUBLIC_BLAST_COIN_NAMES; });
  const doc = JSDOM.fragment(page(false));
  const header = doc.querySelector("[data-coin-chart-header]");
  assert.match(header?.textContent ?? "", /Coin 0x7a3f…::KSTLPromoteDev Luca Romano/);
  assert.equal(header?.querySelector("[data-recent-coins]")?.getAttribute("data-recent-coins"), "tabs");
  assert.ok(header?.querySelector('.creator button[aria-label^="Dev Luca Romano"]'), "the class the header needs to show the name");
  assert.ok(header?.querySelector('[aria-label$="Copy full coin address"]'));
  assert.equal(header?.querySelector('[aria-label="Price currency"]'), null, "a row only the wait shows moves the chart up when the price lands");
});

for (const signedIn of [true, false]) {
  test(`a ${signedIn ? "signed-in reader" : "visitor"} has one shared trade placement even without a market price`, () => {
    const html = page(signedIn, { ...KSTL, presale: { ...KSTL.presale, price_usd: null, multiple: null } });
    const doc = JSDOM.fragment(html);
    assert.equal(doc.querySelectorAll("#coin-trade").length, 1);
    assert.ok(doc.querySelector('#coin-trade [aria-label="Trade"]'));
    assert.doesNotMatch(html, /m-commitbar|trading-entry/);
  });
}

test("the trade bar follows the app's supported venues", () => {
  for (const venue of ["cetus", "bluefin", "aftermath"]) assert.match(page(false, { ...KSTL, presale: { ...KSTL.presale, venue } }), /id="coin-trade"/);
  assert.doesNotMatch(page(false, { ...KSTL, presale: { ...KSTL.presale, venue: "unknown" } }), /id="coin-trade"|trading-entry/);
});

test("R3-34-AC-6: the open bar names its target and commitment action; pending and ended bars retain their actions", () => {
  const html = (key: string) => classes(renderToStaticMarkup(
    <SocialViewerProvider callsign="kaimoreno" signedIn>
      <SaleView detail={fixtureDetail(key)} nowMs={FIXTURE_NOW} viewerEntry={null} />
    </SocialViewerProvider>,
  ));
  const bar = JSDOM.fragment(html("mrdn")).querySelector("div.m-commitbar.onSale");
  assert.equal(bar?.querySelector(".t b.num")?.textContent, "73.68% of target");
  assert.equal(bar?.querySelector(".t span")?.textContent, "Closes in 6h 12m");
  assert.equal(bar?.querySelector('button.k-btn.pri[type="button"]:disabled')?.textContent, "Commit USDC");
  const upcoming = html("sabl").match(/<div class="m-commitbar onSale">.*?<\/div>/)?.[0] ?? "";
  assert.match(upcoming, /Opens in 11d 0h/);
  assert.match(upcoming, /<time[^>]+>14 Oct ’26<\/time>/);
  assert.match(upcoming, /<button aria-pressed="false"[^>]*>.*?Notify me<\/button>/);
  for (const key of ["cblt", "hlcn"]) assert.doesNotMatch(html(key), /m-commitbar/, key);
});
