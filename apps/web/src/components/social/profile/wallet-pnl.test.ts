import assert from "node:assert/strict";
import test from "node:test";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { fetchWalletPnl } from "./pnl-client.ts";

const address = "0x" + "1".repeat(64);
const other = "0x" + "2".repeat(64);

test("only the requested wallet can populate its PnL cache, including full exits and unknown cost", async () => {
  assert.deepEqual(queryKeys.me.pnl(address), [...queryKeys.me.pnl(), address]);
  assert.notDeepEqual(queryKeys.me.pnl(address), queryKeys.me.pnl(other));
  const read = (body: unknown) => fetchWalletPnl({
    getAccessToken: async () => null,
    fetch: async (url, init) => {
      assert.equal(url, "/api/social/me/pnl?wallet=" + address);
      assert.equal(init?.cache, "no-store");
      return Response.json(body);
    },
  }, address);
  const valid = await read({ ...PROFILE_PNL, wallet: address });
  assert.equal(valid.status, "ok");
  assert.equal(valid.body.assets[1]?.tracked_balance, "0");
  assert.equal(valid.body.assets[1]?.realized_usd, "-250.00");
  const missing = await read({ ...PROFILE_PNL, wallet: address, assets: [{ ...PROFILE_PNL.assets[0], basis_usd: null, total_usd: null }] });
  assert.equal(missing.status, "ok");
  assert.equal(missing.body.assets[0]?.basis_usd, null);
  assert.equal((await read(PROFILE_PNL)).status, "error");
  assert.equal((await read({ ...PROFILE_PNL, wallet: other })).status, "error");
});
