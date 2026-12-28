import assert from "node:assert/strict";
import test from "node:test";

import { queryKeys } from "#web/lib/query/keys.ts";
import { fetchPeriodPnl } from "./pnl-client.ts";

test("account results stay with the requested linked wallets and interval", async () => {
  const key = queryKeys.me.periodPnl("a,b", "1w");
  assert.notDeepEqual(key, queryKeys.me.periodPnl("a", "1w"));
  assert.notDeepEqual(key, queryKeys.me.periodPnl("a,b", "1m"));
  assert.notDeepEqual(key, queryKeys.me.portfolioPnl("a,b"));
  const read = (period: string) => fetchPeriodPnl({
    getAccessToken: async () => null,
    fetch: async (url, init) => {
      assert.equal(url, "/api/social/me/pnl?markets=live&period=1w&estimate=1");
      assert.equal(init?.cache, "no-store");
      return Response.json({
        period, start_ms: 0, end_ms: 604800000, realized_usd: "100.00", unrealized_change_usd: "-50.00",
        total_usd: "50.00", capital_usd: "150.00", daily_usd: ["0.00", null, null, null, null, null, null, "50.00"],
      });
    },
  }, "1w");
  const valid = await read("1w");
  assert.equal(valid.status, "ok");
  assert.equal(valid.body.daily_usd[1], null);
  assert.equal(valid.body.total_usd, "50.00");
  assert.equal(valid.body.estimate, undefined);
  const odd = await fetchPeriodPnl({ getAccessToken: async () => null, fetch: async () => Response.json({
    period: "1w", start_ms: 0, end_ms: 1, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null,
    daily_usd: [], estimate: { total_usd: "1.00", realized_usd: "1.00", unrealized_change_usd: "0.00", excluded: [""] },
  }) }, "1w");
  assert.equal(odd.status, "ok");
  assert.equal(odd.status === "ok" ? odd.body.estimate : null, undefined);
  assert.equal((await read("1m")).status, "error");
  const estimate = { total_usd: "1.00", realized_usd: "1.00", unrealized_change_usd: "0.00", excluded: ["A"] };
  const newer = await fetchPeriodPnl({ getAccessToken: async () => null, fetch: async () => Response.json({
    period: "1w", start_ms: 0, end_ms: 1, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null,
    daily_usd: [], estimate: { ...estimate, added_later: 1 }, added_later: 1,
  }) }, "1w");
  assert.deepEqual(newer.status === "ok" && newer.body.estimate, estimate, "an added field does not drop the estimate");
});
