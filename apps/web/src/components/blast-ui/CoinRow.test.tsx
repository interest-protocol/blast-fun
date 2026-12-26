import assert from "node:assert/strict";
import test from "node:test";
import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { renderToStaticMarkup } = await import("react-dom/server");
const { CoinRow } = await import("./CoinRow.tsx");

test("a coin's row in any list draws the check of our coin list or of its read, and a copy draws none", (t) => {
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(withSitePictures(LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, verified_team: true } : row))));
  const checks = (type: string, verified?: boolean) => {
    const row = document.createElement("div");
    row.innerHTML = renderToStaticMarkup(<CoinRow coin={{ type, symbol: "LEAF", verified }} />);
    return [...row.querySelectorAll('.coinVerified')].map((mark) => mark.getAttribute("aria-label"));
  };
  const copy = `0x${"5a".repeat(32)}::leaf::LEAF`;
  assert.deepEqual(checks(listedType("LEAF")), ["Verified"]);
  assert.deepEqual(checks(copy), []);
  assert.deepEqual(checks(copy, true), ["Verified"]);
  assert.deepEqual(checks(listedType("BELL")), ["Verified community"]);
});
