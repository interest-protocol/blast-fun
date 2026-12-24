import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { coinCatalogSlot } from "@blast/core/modules/social/coins/coin-catalog-slot.ts";
import { clearCoinCatalog, CoinCatalogUnavailable, coreCoin, installCoinCatalog, listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom } from "../../test/fixtures/social/test-dom.ts";
import { PageCoins } from "./PageCoins.tsx";
import { pageCoinsJson } from "#web/lib/page-coins.ts";

const LEAF = listedType("LEAF");
const NAME = "</script><script>alert(1)</script>";

test("the browser reads the server's list from the page, whatever a coin is named, and also when it asked too early", async () => {
  installCoinCatalog(LISTED_COIN_ROWS.map((row) => (row.coin_type === LEAF ? { ...row, name: NAME } : row)));
  const html = renderToStaticMarkup(<PageCoins />);
  const { document } = installTestDom();

  // The browser: its own process, with the page still arriving.
  clearCoinCatalog();
  coinCatalogSlot.read = () => JSON.parse(pageCoinsJson() ?? "null");
  assert.throws(() => listedCoins(), CoinCatalogUnavailable);

  document.body.innerHTML = html;
  assert.equal(document.querySelectorAll("script").length, 1, "the list cannot leave its element");
  assert.equal(listedCoins().length, LISTED_COIN_ROWS.filter((row) => row.kind !== "test").length);
  assert.equal(coreCoin(LEAF)?.name, NAME);

  // The same text on both sides, or React would draw the whole page again.
  const { act } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const wrong: unknown[] = [];
  const host = document.createElement("div");
  host.innerHTML = html;
  await act(async () => { hydrateRoot(host, <PageCoins />, { onRecoverableError: (error) => wrong.push(error) }); });
  assert.deepEqual(wrong, []);
});
