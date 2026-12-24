import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { notFound } from "next/navigation.js";
import { createServerInsertedHTML } from "next/dist/server/app-render/server-inserted-html.js";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { coinCatalogSlot } from "@blast/core/modules/social/coins/coin-catalog-slot.ts";
import { clearCoinCatalog, CoinCatalogUnavailable, coreCoin, installCoinCatalog, listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom } from "../../test/fixtures/social/test-dom.ts";
import { PageCoins } from "./PageCoins.tsx";
import { pageCoinsJson } from "#web/lib/page-coins.ts";

const LEAF = listedType("LEAF");
const NAME = "</script><script>alert(1)</script>";

/** A page as Next's server answers it: what the page drew, or null if it failed, and what goes into the head by itself. */
function served(page: ReactNode) {
  const { ServerInsertedHTMLProvider, renderServerInsertedHTML } = createServerInsertedHTML();
  let drawn: string | null = null;
  let failure: unknown;
  try {
    drawn = renderToStaticMarkup(<ServerInsertedHTMLProvider><PageCoins>{page}</PageCoins></ServerInsertedHTMLProvider>);
  } catch (error) {
    failure = error;
  }
  const head = () => renderToStaticMarkup(<>{renderServerInsertedHTML()}</>);
  return { drawn, failure, head: head(), later: head() };
}

test("the browser reads the server's list from the page, whatever a coin is named, and also when it asked too early", async () => {
  installCoinCatalog(LISTED_COIN_ROWS.map((row) => (row.coin_type === LEAF ? { ...row, name: NAME } : row)));
  const { drawn, head, later } = served(<p>Page</p>);
  assert.equal(drawn, "<p>Page</p>");
  assert.equal(later, "", "a page sent in parts carries the list once");
  const { document } = installTestDom();

  // The browser: its own process, with the page still arriving.
  clearCoinCatalog();
  coinCatalogSlot.read = () => JSON.parse(pageCoinsJson() ?? "null");
  assert.throws(() => listedCoins(), CoinCatalogUnavailable);

  document.head.innerHTML = head;
  assert.equal(document.querySelectorAll("script").length, 1, "the list cannot leave its element");
  assert.equal(listedCoins().length, LISTED_COIN_ROWS.filter((row) => row.kind !== "test").length);
  assert.equal(coreCoin(LEAF)?.name, NAME);

  // The same text on both sides, or React would draw the whole page again.
  const { act } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const wrong: unknown[] = [];
  const host = document.createElement("div");
  host.innerHTML = drawn;
  await act(async () => { hydrateRoot(host, <PageCoins><p>Page</p></PageCoins>, { onRecoverableError: (error) => wrong.push(error) }); });
  assert.deepEqual(wrong, []);
});

test("a page that answers 404 or fails still brings the list", () => {
  installCoinCatalog(LISTED_COIN_ROWS);
  const Missing = () => notFound();
  const Broken = () => { throw new Error("broken"); };
  for (const page of [<Missing key="missing" />, <Broken key="broken" />]) {
    const { drawn, failure, head } = served(page);
    assert.equal(drawn, null);
    assert.ok(failure);
    assert.ok(head.includes('<script id="listed-coins"') && head.includes(LEAF), "the list is in the page");
  }
});

test("every page is inside the list's element: one layout draws the document, and the page only within it", () => {
  const app = new URL("../app/", import.meta.url);
  const documents = readdirSync(app, { recursive: true }).map(String)
    .filter((name) => /\.tsx$/.test(name) && !/\.test\./.test(name) && /<html[\s>]/.test(readFileSync(new URL(name, app), "utf8")));
  assert.deepEqual(documents.sort(), ["global-error.tsx", "layout.tsx"]);
  assert.match(readFileSync(new URL("layout.tsx", app), "utf8"), /<body>\s*<PageCoins>[\s\S]*\{children\}[\s\S]*<\/PageCoins>\s*<\/body>/);
});
