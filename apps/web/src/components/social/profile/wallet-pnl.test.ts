import assert from "node:assert/strict";
import test from "node:test";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { QueryRefusal, shouldRetry, unwrapApiResult } from "#web/lib/query/client.ts";
import { fetchPeriodPnl, fetchPortfolioPnl, fetchWalletPnl } from "./pnl-client.ts";

const address = "0x" + "1".repeat(64);
const other = "0x" + "2".repeat(64);

test("only the requested wallet can populate its PnL cache, including full exits and unknown cost", async () => {
  assert.deepEqual(queryKeys.me.pnl(address), [...queryKeys.me.pnl(), address]);
  assert.notDeepEqual(queryKeys.me.pnl(address), queryKeys.me.pnl(other));
  const read = (body: unknown) => fetchWalletPnl({
    getAccessToken: async () => null,
    fetch: async (url, init) => {
      assert.equal(url, "/api/social/me/pnl?markets=live&wallet=" + address);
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
  assert.equal((await read(PROFILE_PNL)).status, "refused");
  assert.equal((await read({ ...PROFILE_PNL, wallet: other })).status, "error");
});

test("an account response cannot populate wallet, card or period reads or trigger network retries", async () => {
  const options = { getAccessToken: async () => null, fetch: async () => Response.json(PROFILE_PNL) };
  for (const result of [await fetchWalletPnl(options, address), await fetchPortfolioPnl(options), await fetchPeriodPnl(options, "1w")]) {
    assert.equal(result.status, "refused");
    assert.equal(result.code, "pnl_scope_unavailable");
    assert.throws(() => unwrapApiResult(result), error => error instanceof QueryRefusal && error.code === "pnl_scope_unavailable" && !shouldRetry(0, error));
  }
  for (const body of [{ ...PROFILE_PNL, card: "wrong" }, { ...PROFILE_PNL, totals: {} }, null]) {
    const result = await fetchPortfolioPnl({ ...options, fetch: async () => Response.json(body) });
    assert.equal(result.status, "error");
    assert.equal(result.code, "invalid_response");
  }
  const upgraded = await fetchPortfolioPnl({ ...options, fetch: async () => Response.json({ ...PROFILE_PNL, card: "portfolio", extra: true }) });
  assert.equal(upgraded.status, "ok");
  assert.equal(upgraded.body.card, "portfolio");
});
