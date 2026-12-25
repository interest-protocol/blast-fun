import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { EMPTY_SALE_METADATA, SALE_METADATA_FIELDS, type SocialSaleMetadata } from "@blast/core/modules/social/contracts/sales.ts";

import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { fixtureCoinMarket } from "../../../test/fixtures/presale-pages/market-fixtures.ts";
import {
  EDIT_DETAILS_FIELDS,
  coverTooLarge,
  editFieldMessage,
  editInputValue,
  editRequestOf,
  editValuesOf,
  fetchSaleDetails,
  saleDetailsRefusal,
  saveSaleDetails,
  uploadSaleCover,
} from "./sale-details";
import { EditDetailsSheet, SaleLinks, type SaleDetailsState } from "./SaleDetails";
import { SaleView } from "./SaleView";
import { openSalePage } from "../../../test/fixtures/presale-pages/sale-page.ts";

/** R3-28: the sale page's cover, tagline and links, and the creator's Edit details sheet. */

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const FULL: SocialSaleMetadata = {
  tagline: "Onchain FX for stablecoins on Sui",
  site: "https://www.meridian.finance/",
  x_handle: "meridianfx",
  telegram: "meridianfx",
  docs_url: "https://docs.meridian.finance/intro",
  audit_url: "https://audits.example/meridian.pdf",
  cover: { url: "https://blob.example/sale-covers/m.webp", width: 1_536, height: 512 },
  launch_at_ms: null,
};

function sale(metadata: SocialSaleMetadata | null, phase?: "cancelled") {
  const detail = fixtureDetail("mrdn");
  return { ...detail, presale: { ...detail.presale, metadata, ...(phase ? { phase } : {}) } };
}

const render = (metadata: SocialSaleMetadata | null, phase?: "cancelled") =>
  renderToStaticMarkup(<SaleView detail={sale(metadata, phase)} nowMs={FIXTURE_NOW} viewerEntry={null} />);

test("the About row opens the creator's words, whole cover and links; a sale without any has no such row", async (t) => {
  const { container, open } = await openSalePage(t, <SaleView detail={sale({ ...FULL, tagline: "<b>bold</b> claims" })} nowMs={FIXTURE_NOW} viewerEntry={null} />);
  const row = await open("About");
  assert.equal(row?.textContent, "About Website, X, Telegram, Docs, Audit");
  const about = container.querySelector(".sale-about")!;
  const cover = about.querySelector(".sale-about-cover img")!;
  assert.deepEqual([cover.getAttribute("src"), cover.getAttribute("width"), cover.getAttribute("height")], [FULL.cover!.url, "1536", "512"]);
  assert.equal(about.querySelector("p.sale-tag")?.textContent, "<b>bold</b> claims", "plain text, never markup");
  assert.deepEqual([...about.querySelectorAll('a[target="_blank"]')].map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("rel")]), [
    ["Website", "https://www.meridian.finance/", "nofollow noopener"],
    ["X", "https://x.com/meridianfx", "nofollow noopener"],
    ["Telegram", "https://t.me/meridianfx", "nofollow noopener"],
    ["Docs", "https://docs.meridian.finance/intro", "nofollow noopener"],
    ["Audit report", "https://audits.example/meridian.pdf", "nofollow noopener"],
  ]);
  assert.doesNotMatch(render(null), /About/);
  const some = renderToStaticMarkup(<SaleLinks metadata={{ ...EMPTY_SALE_METADATA, telegram: "meridianfx" }} />);
  assert.deepEqual([...some.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]), ["https://t.me/meridianfx"]);
});

test("a raising presale wears the coin header: its ticker once, its maker, Share and one follow icon", () => {
  const detail = sale(null);
  const html = renderToStaticMarkup(<SaleView detail={{ ...detail, presale: { ...detail.presale, name: "$sat", symbol: "$SAT" } }} nowMs={FIXTURE_NOW} viewerEntry={null} />);
  const document = new JSDOM(html).window.document;
  const header = document.querySelector(".sale-head")!;
  assert.equal(document.querySelectorAll("h1").length, 1);
  assert.equal(header.querySelector("[data-coin-identity] h1")?.textContent?.trim(), "$SAT", "a preformatted ticker has one $");
  assert.ok(header.querySelector("[data-coin-identity] [data-coin-mark]"), "the coin mark leads the name");
  assert.ok(header.compareDocumentPosition(document.querySelector('[role="progressbar"]')!) & 4, "the head comes before the first screen");
  assert.ok(header.querySelector('button[aria-label="Share"][aria-haspopup="menu"]'));
  assert.equal(header.querySelectorAll('button[aria-label="Follow $SAT"]').length, 1);
  assert.equal(document.querySelectorAll("[data-follow-button]").length, 0, "the icon is the only follow control");
  assert.ok(header.querySelector('a[href="/@lucaromano"]'));
  assert.equal(document.querySelector("[data-sale-page]")?.getAttribute("data-shell-aside"), "wide", "the page asks the shell for the boards' 380px column");
});

/** On 2026-12-24 a graduated presale whose pool no chart follows offered a share card that said "Market cap \u2014" and never filled. */
test("a graduated presale offers the share card only where a charted pool can fill it, and holds its place while the pool is read", () => {
  const detail = fixtureDetail("kstl");
  const trading = { ...detail, presale: { ...detail.presale, phase: "trading" as const } };
  const pool = { id: `0x${"9".repeat(64)}`, venue: "bluefin", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  function share(market?: ReturnType<typeof fixtureCoinMarket> | null) {
    const client = createTestQueryClient();
    if (market !== undefined) client.setQueryData([...queryKeys.home.all, "market", detail.presale.sale_token], market);
    const page = JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, <SaleView detail={trading} nowMs={FIXTURE_NOW} viewerEntry={null} />)));
    return [...page.querySelectorAll<HTMLButtonElement>('button[aria-label^="Share"]')]
      .map((button) => `${button.getAttribute("aria-label")!.startsWith("Share card") ? "card" : "menu"}${button.disabled ? ", waiting" : ""}`);
  }
  assert.deepEqual(share(), ["card, waiting"]);
  assert.deepEqual(share(fixtureCoinMarket({ pool })), ["card"]);
  assert.deepEqual(share(fixtureCoinMarket({ pool: { ...pool, venue: "aftermath" } })), ["menu"], "a venue the chart does not follow");
  assert.deepEqual(share(null), ["menu"], "no market answered");
});

test("a presale raising test money has no follow icon, as on a coin page", () => {
  const base = fixtureDetail("mrdn");
  const detail = { ...base, presale: { ...base.presale, quote_type: CREATE_TEST_SUI_QUOTE_TYPE } };
  const page = JSDOM.fragment(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.equal(page.querySelector('.sale-head button[aria-label^="Follow"]'), null);
  assert.ok(page.querySelector('.sale-head button[aria-label="Share"]'));
});

test("Details copies each full address when its shortened value is pressed", async (t) => {
  const detail = fixtureDetail("mrdn");
  const tag = "0xa4b26f48bfc80014053b91f3d41bf115b1b2f20c1bcc07f4913c6d0bd4a433fc::meridian::MRDN";
  const { container, open, window } = await openSalePage(t, <SaleView detail={{ ...detail, presale: { ...detail.presale, sale_token: tag } }} nowMs={FIXTURE_NOW} viewerEntry={null} />);
  await open("Details");
  const copies: string[] = [];
  Object.defineProperty(window.navigator, "clipboard", { value: { writeText: async (value: string) => { copies.push(value); } }, configurable: true });
  for (const label of ["Copy full coin address", "Copy creator address"]) {
    const button = container.querySelector<HTMLElement>(`dd button[aria-label$="${label}"]`)!;
    await act(async () => button.click());
    assert.ok(button.hasAttribute("data-copied"), label);
  }
  assert.deepEqual(copies, [tag, detail.creator!.wallet]);
});

test("a graduated sale shares the coin identity, its address and its stage", () => {
  const detail = sale(null);
  const trading = new JSDOM(renderToStaticMarkup(<SaleView detail={{ ...detail, presale: { ...detail.presale, phase: "trading", symbol: "$MRDN" } }} nowMs={FIXTURE_NOW} viewerEntry={null} />)).window.document;
  assert.match(trading.querySelector("[data-coin-identity] h1")!.textContent!, /\$MRDN/);
  assert.match(trading.querySelector("[data-coin-chart-header]")!.textContent!, /Graduated/);
  assert.ok(trading.querySelector('[aria-label$="Copy full coin address"]'));
  assert.doesNotMatch(trading.body.textContent!, /LP locked/);
});

test("R3-28-AC-3 / AC-6: a visitor's and a cancelled sale's page offer no editing: no Edit details, no cover button", () => {
  for (const html of [render(FULL), render(FULL, "cancelled")]) {
    assert.ok(!text(html).includes("Edit details"));
    assert.ok(!html.includes("Change cover"));
    assert.doesNotMatch(html, /<dialog|role="dialog"/);
  }
  const signedIn = renderToStaticMarkup(
    <SocialViewerProvider callsign="kaimoreno" signedIn>
      <SaleView detail={sale(FULL)} nowMs={FIXTURE_NOW} viewerEntry={null} />
    </SocialViewerProvider>,
  );
  // On the server even a signed-in reader gets the shared HTML: whether they may edit is asked in the browser.
  assert.ok(!text(signedIn).includes("Edit details"));
});

const details = (metadata: SocialSaleMetadata | null): SaleDetailsState => ({
  metadata,
  editable: true,
  api: { getAccessToken: async () => null },
  adopt: () => undefined,
});

test("R3-28: the sheet retains its name, cover row, six fields and Save; no term anywhere", () => {
  const html = renderToStaticMarkup(<EditDetailsSheet details={details(FULL)} onClose={() => undefined} open sale={sale(FULL).presale} />);
  const words = text(html);
  assert.match(html, /<dialog[^>]*open=""/);
  assert.match(words, /Edit Meridian's details/);
  assert.match(words, /Edit details/);
  assert.match(words, /Replace banner/);
  assert.match(words, /One line about it 33\/120 Website X @ Telegram t\.me\/ Docs Audit report Save/);
  assert.match(html, /placeholder="What it does, in a line"/);
  assert.match(html, /value="www\.meridian\.finance\/"/);
  assert.match(words, /33\/120/);
  assert.match(words, /Save/);
  for (const term of ["Target", "Wallet cap", "Minimum", "Vesting", "Raise in", "Venue", "Supply"]) assert.ok(!words.includes(term), term);
  const empty = text(renderToStaticMarkup(<EditDetailsSheet details={details(null)} onClose={() => undefined} open sale={sale(null).presale} />));
  assert.match(empty, /Add a banner/);
});

test("R3-28-AC-8: every input of the sheet is a metadata column, by name", () => {
  assert.deepEqual(EDIT_DETAILS_FIELDS.map((field) => field.key), [...SALE_METADATA_FIELDS]);
  assert.deepEqual(Object.keys(editRequestOf(editValuesOf(FULL))).sort(), [...SALE_METADATA_FIELDS].sort());
  assert.deepEqual(EDIT_DETAILS_FIELDS.map((field) => [field.label, field.placeholder, field.pre ?? ""]), [
    ["One line about it", "What it does, in a line", ""],
    ["Website", "meridian.finance", ""],
    ["X", "meridianfx", "@"],
    ["Telegram", "meridianfx", "t.me/"],
    ["Docs", "docs.meridian.finance", ""],
    ["Audit report", "Link to the PDF or page", ""],
  ]);
});

test("R3-28-AC-5: each inline error is the gate's wording; a pasted X or Telegram link becomes the handle", () => {
  assert.equal(editFieldMessage("site", "not a site"), "That isn't a web address");
  assert.equal(editFieldMessage("docs_url", "ftp://docs.example"), "That isn't a web address");
  assert.equal(editFieldMessage("audit_url", "https://user@audits.example"), "That isn't a web address");
  assert.equal(editFieldMessage("x_handle", "a".repeat(16)), "Up to 15 letters, digits or _");
  assert.equal(editFieldMessage("telegram", "abcd"), "5 to 32 letters, digits or _");
  for (const [key, value] of [["site", ""], ["site", "meridian.finance"], ["x_handle", "meridianfx"], ["telegram", "meridianfx"], ["tagline", "Fine"]] as const) {
    assert.equal(editFieldMessage(key, value), "", `${key} ${value}`);
  }
  assert.equal(editFieldMessage("tagline", "🚀".repeat(120)), "");
  assert.equal(editFieldMessage("tagline", "a".repeat(121)), "Keep it to 120 characters");
  assert.equal(editInputValue("x_handle", "https://x.com/@meridianfx"), "meridianfx");
  assert.equal(editInputValue("telegram", "t.me/meridianfx"), "meridianfx");
  assert.equal(editInputValue("site", "https://meridian.finance"), "https://meridian.finance");
  assert.equal(coverTooLarge(new Blob([new Uint8Array(4_000_001)])), true);
  assert.equal(coverTooLarge(new Blob([new Uint8Array(4_000_000)])), false);
  assert.equal(saleDetailsRefusal({ status: "refused", code: "body_too_large", retryAfterSeconds: null }), "Use an image under 4 MB Code: body_too_large.");
  assert.equal(saleDetailsRefusal({ status: "error" }), "That didn't save. Nothing changed; try again in a moment. Code: request_failed.");
});

test("R3-28 (OA-16): every call goes through callSocialApi: a wallet session sends its cookie only, a cover goes as multipart", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const id = `0x${"ab".repeat(32)}`;
  const answer = { presale_id: id, metadata: FULL, editable: true };
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json(answer);
  }) as typeof globalThis.fetch;
  const options = { getAccessToken: async () => null, fetch };
  assert.equal((await fetchSaleDetails(options, id)).status, "ok");
  assert.equal((await saveSaleDetails(options, id, { tagline: "x" })).status, "ok");
  assert.equal((await uploadSaleCover(options, id, new Blob([new Uint8Array([1])], { type: "image/png" }))).status, "ok");
  assert.deepEqual(calls.map((call) => [call.init.method, call.url]), [
    ["GET", `/api/social/sales/${id}/metadata`],
    ["PUT", `/api/social/sales/${id}/metadata`],
    ["POST", `/api/social/sales/${id}/cover`],
  ]);
  for (const call of calls) {
    assert.equal(call.init.credentials, "same-origin");
    assert.equal((call.init.headers as Record<string, string>).authorization, undefined);
  }
  const upload = calls[2]!.init;
  assert.ok(upload.body instanceof FormData);
  assert.ok((upload.body as FormData).get("cover") instanceof Blob);
  assert.equal((upload.headers as Record<string, string>)["content-type"], undefined, "the browser sets the multipart boundary");
  const withToken = { getAccessToken: async () => "token", fetch };
  await saveSaleDetails(withToken, id, {});
  assert.equal((calls.at(-1)!.init.headers as Record<string, string>).authorization, "Bearer token");
});

test("a cancelled sale says the money goes back and what was raised, with no launch and no split", () => {
  const words = text(render(null, "cancelled"));
  assert.match(words, /Target missed All money goes back 73% full 250,000 USDC Backers 1,012 Details/);
  assert.doesNotMatch(words, /Trading starts|Market cap|Risk|Where coins/);
});
