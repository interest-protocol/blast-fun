import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ShellActionsProvider } from "#web/components/blast-ui/shell-actions.tsx";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { inApp, openSalePage } from "../../../test/fixtures/presale-pages/sale-page.ts";
import { SaleView } from "./SaleView";

const KSTL = fixtureDetail("kstl");
const classes = (html: string) => html.replace(/class="([^"]*)"/g, (_, names: string) => `class="${[...new Set(names.split(" "))].join(" ")}"`);
const page = (signedIn: boolean, detail = KSTL) => {
  const client = createTestQueryClient();
  const html = classes(renderToStaticMarkup(withQueryClient(client, inApp(
    <ShellActionsProvider><SocialViewerProvider signedIn={signedIn}>
      <SaleView commit={{ open: () => undefined }} detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />
    </SocialViewerProvider></ShellActionsProvider>,
  ))));
  client.clear();
  return html;
};

test("a traded presale's header matches a coin page: recent coins as tabs, a shortened address, the named dev last", (t) => {
  process.env.NEXT_PUBLIC_BLAST_COIN_NAMES = "1";
  t.after(() => { delete process.env.NEXT_PUBLIC_BLAST_COIN_NAMES; });
  const doc = JSDOM.fragment(page(false));
  const header = doc.querySelector("[data-coin-chart-header]");
  assert.match(header?.textContent ?? "", /Coin 0x7a3f…::KSTLPromoteDev Luca Romano/);
  assert.ok(header?.querySelector("[data-recent-coins]"));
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

test("the raising sale's button says what this viewer can do now, and an ended sale has none", () => {
  const button = (key: string, signedIn = true) => JSDOM.fragment(page(signedIn, fixtureDetail(key))).querySelector("div.m-commitbar.onSale button");
  assert.equal(button("mrdn")?.textContent, "Buy MRDN");
  assert.equal(button("mrdn", false)?.textContent, "Buy MRDN", "a visitor is known to be signed out only in the browser");
  const soon = button("sabl")!;
  assert.match(soon.textContent!, /^Opens in 11d 0h/);
  assert.equal(soon.getAttribute("aria-disabled"), "true");
  for (const key of ["cblt", "hlcn"]) assert.equal(button(key), null, key);
});

// Fails if a press on a row near the phone's bottom button scrolls the page: it would end on something else and open nothing.
test("a row under the phone's button moves clear of it for the keyboard, and stays for a press", async (t) => {
  const { container } = await openSalePage(t, <SaleView commit={{ open: () => undefined }} detail={fixtureDetail("mrdn")} nowMs={FIXTURE_NOW} viewerEntry={null} />);
  const row = container.querySelector<HTMLElement>("button[aria-expanded]")!;
  const under = { top: 700, bottom: 744, height: 44 } as DOMRect;
  row.getBoundingClientRect = () => under;
  container.querySelector<HTMLElement>(".m-commitbar")!.getBoundingClientRect = () => under;
  let scrolled = 0;
  row.scrollIntoView = () => { scrolled += 1; };
  const focus = (byKeyboard: boolean) => {
    row.blur();
    const matches = (selector: string) => (selector === ":focus-visible" ? byKeyboard : HTMLElement.prototype.matches.call(row, selector));
    Object.defineProperty(row, "matches", { configurable: true, value: matches });
    act(() => row.focus());
    return scrolled;
  };
  assert.deepEqual([focus(false), focus(true)], [0, 1]);
});
