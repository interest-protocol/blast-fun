import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { Quote } from "@mayanfinance/swap-sdk";

import { CHAINS, DESTINATIONS } from "./bridge-model.ts";
import { bridgeOutLoss, lossNeedsReview, PRICE_WAIT_MS, worstLoss } from "./bridge-safety.ts";

const [quote] = JSON.parse(readFileSync(new URL("../../../../test/fixtures/social/bridge/all-routes-base-eth-sui.json", import.meta.url), "utf8")) as [Quote];

test("a price read that never answers ends without a USD loss check", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const loss = worstLoss({ quote, chain: "base", token: CHAINS.base.tokens[0], to: DESTINATIONS[0]!, read: () => new Promise(() => undefined), now: () => 0 });
  t.mock.timers.tick(PRICE_WAIT_MS);
  assert.equal(await loss, null);
});

test("Polygon native coin uses its quoted minimum in both directions without a USD lookup", async (t) => {
  const read = t.mock.fn(async () => null);
  const inbound = await worstLoss({ quote, chain: "polygon", token: CHAINS.polygon.tokens[0], to: DESTINATIONS[0]!, read, now: () => 0 });
  const outbound = await bridgeOutLoss({ sent: 20, minimum: 75, from: "SUI", chain: "polygon", to: "native", read });
  assert.equal(lossNeedsReview(inbound), false);
  assert.equal(lossNeedsReview(outbound), false);
  assert.equal(read.mock.callCount(), 0);
});
