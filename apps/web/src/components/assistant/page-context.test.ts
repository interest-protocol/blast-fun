import assert from "node:assert/strict";
import test from "node:test";

import { pageContextSchema } from "@blast/core/modules/assistant/contract.ts";
import { coinPagePath, shortCoinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { pageContext } from "./page-context.ts";

const coinType = `0x${"ab".repeat(32)}::joey::JOEY`;
const launchId = `0x${"cd".repeat(32)}`;

test("\"this coin\" is the coin in the address, however the link writes it", () => {
  assert.deepEqual(pageContext(coinPagePath(coinType)), { page: "coin", coin: { network: "sui:mainnet", id: coinType } });
  assert.deepEqual(pageContext(shortCoinPagePath(launchId)!), { page: "coin", coin: { network: "sui:mainnet", id: launchId } });
  assert.deepEqual(pageContext("/coin/%E0%A4%A"), { page: "coin" });
});

test("every page gives the agent something it accepts, and never whose profile it is", () => {
  const pages = ["/", "/feed", "/launch", "/leaderboard", "/presale/0x1", "/@alex", "/settings", "/coin/x"].map((path) => pageContextSchema.parse(pageContext(path)));
  assert.deepEqual(pages.map(({ page }) => page), ["home", "home", "launch", "leaderboard", "presale", "profile", "other", "coin"]);
  assert.ok(!JSON.stringify(pages).includes("alex"));
});
