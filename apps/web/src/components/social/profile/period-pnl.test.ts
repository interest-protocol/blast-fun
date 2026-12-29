import assert from "node:assert/strict";
import test from "node:test";

import { queryKeys } from "#web/lib/query/keys.ts";
import { fetchPeriodPnl, fetchPnlReplay, fetchPublicPnlReplay } from "./pnl-client.ts";
import { fetchMutuals } from "./profile-client.ts";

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

test("a field the server adds later leaves a card's replay and the mutual followers in place", async (t) => {
  const replay = { replay: "portfolio", range: "1w", coin_type: null, start_ms: 0, end_ms: 1, points: [{ at_ms: 0, value_usd: 1 }], trades: [] };
  const newer = { ...replay, points: [{ at_ms: 0, value_usd: 1, added_later: 1 }] };
  const options = { getAccessToken: async () => null, fetch: async () => Response.json(newer) };
  const own = await fetchPnlReplay(options, { range: "1w" });
  assert.deepEqual(own.status === "ok" && own.body, replay);
  t.mock.method(globalThis, "fetch", async () => Response.json(newer));
  const theirs = await fetchPublicPnlReplay("anna", { range: "1w" }, new AbortController().signal);
  assert.deepEqual(theirs.status === "ok" && theirs.body, replay);
  const account = { callsign: "theo", display_name: "Theo", avatar_url: null };
  const mutuals = await fetchMutuals({ ...options, fetch: async () => Response.json({ accounts: [{ ...account, added_later: 1 }], total: 1 }) }, "anna");
  assert.deepEqual(mutuals.status === "ok" && mutuals.body, { accounts: [account], total: 1 });
});
