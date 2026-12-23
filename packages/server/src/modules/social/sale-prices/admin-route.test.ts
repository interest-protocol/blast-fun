import assert from "node:assert/strict";
import test from "node:test";

import { createAdminPricesRoute } from "./admin-route.ts";

const post = (body: unknown) => new Request("https://backend.test/api/admin/prices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("a price is a whole number from 1 to 100000 with a reason", async () => {
  const route = createAdminPricesRoute(() => { throw new Error("Database must not be reached"); }, () => ({ coinNames: null, coinNamesRead: false, promotions: null, promotedSpotsRead: false, social: { presaleFeeTreasury: null } }));
  for (const body of [
    null, {},
    { product: "coin_name", amount: 0, reason: "x" },
    { product: "coin_name", amount: 1.5, reason: "x" },
    { product: "coin_name", amount: "50", reason: "x" },
    { product: "coin_name", amount: 100_001, reason: "x" },
    { product: "coin_name", amount: 50 },
    { product: "coin_name", amount: 50, reason: " " },
    { product: "launch", amount: 50, reason: "x" },
  ]) assert.equal((await route(post(body))).status, 400, JSON.stringify(body));
  assert.equal((await route(post({ product: "coin_name", amount: 50, reason: "x" }))).status, 503);
});
