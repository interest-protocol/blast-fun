import assert from "node:assert/strict";
import { test } from "node:test";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coinShareMetadata } from "./share.ts";

test("every coin gets the same large X preview, built from its own share image", () => {
  // JOEY used to be excepted here with a static square icon keyed to its coin type.
  // One asset deciding a branch is what AGENTS.md bans, so the exception is gone and the
  // coin that had it takes the shared path like any other.
  for (const coinType of [
    "0xbcd73dc8d774982c2da4e07cd1c6803ec29e128821d1ade9e9a7ce4975b44944::joey::JOEY",
    "0x2::joey::JOEY",
  ]) {
    const metadata = coinShareMetadata({ coinType, name: "JOEY", symbol: "JOEY", canonical: coinPagePath(coinType) });
    assert.ok(metadata.twitter && "card" in metadata.twitter);
    assert.equal(metadata.twitter.card, "summary_large_image");
    assert.deepEqual(metadata.twitter.images, metadata.openGraph?.images);
  }
});
