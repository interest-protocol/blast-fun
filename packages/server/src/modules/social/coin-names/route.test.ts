import assert from "node:assert/strict";
import test from "node:test";

import { installRuntimeConfig } from "../../../../test/fixtures/config/runtime-config.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import { buy, unsettledName } from "./route.ts";

test("a page that still shows a price in USDC can buy nothing, though names are on sale", async () => {
  installRuntimeConfig({ BLAST_COIN_NAMES_READ: "1", BLAST_COIN_NAME_TREASURY: `0x${"7".repeat(64)}` });
  const context = {
    caller: { kind: "privy", did: "did:privy:old-page" },
    consumeAccount: async () => undefined,
    request: new Request("https://backend.test/api/social/me/coin-names", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ coin_key: `0x${"c3".repeat(32)}`, name: "x69" }),
    }),
    json: (body: unknown) => Response.json(body),
    transaction: () => { throw new Error("No order may be opened"); },
  } as unknown as SocialRequestContext;
  assert.deepEqual(await (await buy(context)).json(), { status: "refused", reason: "closed" });
});

test("regression: a name's payment that can still land is pending, never a failed one", () => {
  const pending = { status: "refused", reason: "payment_pending" };
  assert.deepEqual(unsettledName("missing", "expired"), pending, "its buyer may pay for another name, and this one may still land");
  assert.deepEqual(unsettledName("unknown", "expired"), pending);
  assert.equal(unsettledName("unpaid", "expired"), null, "the expired order itself says that nothing was paid");
  assert.equal(unsettledName("missing", "held"), null, "the held order says that it waits");
});
