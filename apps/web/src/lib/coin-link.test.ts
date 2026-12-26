import assert from "node:assert/strict";
import { test } from "node:test";
import { COIN_CARD_VERSION, coinLink } from "./coin-link.ts";
import { SITE_ORIGIN } from "./site.ts";

test("a coin's shared link names its picture's design, so X reads the preview again after a new one", () => {
  assert.equal(coinLink(null, "/coin/0x2::sui::SUI"), `${SITE_ORIGIN}/coin/0x2::sui::SUI?v=${COIN_CARD_VERSION}`);
  assert.equal(coinLink("nogas", "/coin/0x2::sui::SUI"), `${SITE_ORIGIN}/coin/nogas`, "a bought name stays bare");
  const sale = `${SITE_ORIGIN}/presale/0x1?share=3-ab`;
  assert.equal(coinLink(null, sale), sale, "a sale's link already changes with its figures");
});
