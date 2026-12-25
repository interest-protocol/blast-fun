import assert from "node:assert/strict";
import test from "node:test";

import type { Pool } from "pg";

import { createAdminCoinNamesRoute } from "./admin-route.ts";

test("a name is given only to a whole wallet address, never to one that lost characters", async () => {
  // Without a replica the coin's lookup, the step after the body is checked, fails closed.
  delete process.env.DATABASE_REPLICA_URL;
  const route = createAdminCoinNamesRoute(() => ({}) as Pool);
  const assign = async (owner: string) => {
    const response = await route(new Request("https://backend.test/api/admin/coin-names", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "assign", name: "x69", coin_key: `0x${"c3".repeat(32)}::x69::X69`, owner, days: 30, note: "partner" }),
    }));
    return (await response.json() as { error: { code: string; message: string } }).error;
  };
  const wallet = `0x${"7a".repeat(32)}`;
  for (const whole of [wallet, ` 0x${"7A".repeat(32)} `]) assert.equal((await assign(whole)).code, "ADMIN_UNAVAILABLE", "a whole address gets past the check");
  for (const [cut, problem] of [["0x7a7a7a7a", "56 characters missing"], ["0x2", "63 characters missing"], ["kai.sui", "Not a Sui address"]] as const) {
    assert.deepEqual(await assign(cut), { code: "ADMIN_REQUEST_INVALID", message: `Owner wallet: ${problem}.` });
  }
});
