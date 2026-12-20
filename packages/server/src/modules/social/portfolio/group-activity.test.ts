import assert from "node:assert/strict";
import test from "node:test";
import { assertReadOnlyStatement, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { groupActivitySchema } from "@blast/core/modules/social/contracts/group-activity.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createGroupActivityRoute } from "./group-activity.ts";
import { GROUP_COVERAGE } from "./group-activity-sql.ts";

const address = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const coin = address(1) + "::coin::GROUP";
const origin = "https://blast.fun";
const request = { wallets: [address(2), address(3)], after_checkpoint: "100", map_checkpoint: "120" };
const initial = {
  first: "1", receipts: "120", market: "120", presale: null, presale_id: null,
  deployment_fingerprint: "blast", chain_id: "mainnet",
};

function setup(high: Record<string, unknown> = {}, rows: unknown[] = [{ key: null, action: null, event: null }]) {
  const calls: string[] = [];
  let visible = true;
  const chain = { async read(sql: string) {
    assertReadOnlyStatement(sql);
    calls.push(sql);
    return { rows: sql === GROUP_COVERAGE ? [{ ...initial, ...high }] : rows };
  } } as unknown as ReadableDatabase;
  const unused = () => { throw new Error("No primary or identity lookups"); };
  const handler = createGroupActivityRoute(createSocialRouteKit({
    expectedOrigin: origin, verifyAccessToken: unused, accounts: { resolve: unused, resolveWallet: unused },
    limiter: new MemoryRateLimiter(), tradingVisible: () => visible, primary: unused, metricSampleRate: 0,
  }), () => chain);
  const post = (body: unknown, subject = coin) => handler(new Request(`${origin}/api/social/coins/${encodeURIComponent(subject)}/group-activity`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), testClient("203.0.113.9"));
  return {
    calls, post, hide: () => { visible = false; },
    page: async (body: unknown = request) => groupActivitySchema.parse(await (await post(body)).json()),
  };
}

test("group reads are anonymous, coalesced by membership and never shared by a CDN", async () => {
  const api = setup();
  const [a, b] = await Promise.all([api.post(request), api.post({ ...request, wallets: [...request.wallets].reverse() })]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.match(a.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(api.calls.length, 2);
  api.hide();
  assert.equal((await api.post(request)).status, 404);
  assert.equal(api.calls.length, 2);
});

test("strict request bounds precede the wallet read", async () => {
  const api = setup();
  for (const body of [
    { ...request, wallets: [] }, { ...request, wallets: [address(0)] }, { ...request, wallets: [address(0xdead)] },
    { ...request, wallets: [address(2), address(2)] }, { ...request, wallets: Array.from({ length: 201 }, (_, i) => address(i + 1)) },
    { ...request, after_checkpoint: "9223372036854775808" }, { ...request, after_checkpoint: 0 }, { ...request, owner: true },
  ]) assert.equal((await api.post(body)).status, 400);
  assert.equal((await api.post(request, "not-a-coin")).status, 400);
  assert.equal((await api.post({ ...request, before: "a".repeat(17_000) })).status, 413);
  assert.equal(api.calls.length, 0);
});

test("unavailable, lag, missing prefix, a bounded window, and a quiet covered interval differ", async () => {
  const missing = await setup({ first: null, receipts: null }).page();
  assert.equal(missing.status, "unavailable");
  assert.deepEqual(missing.gaps, ["receipt_coverage_missing"]);
  const past = await setup({ receipts: "90" }).page();
  assert.equal(past.status, "behind");
  assert.equal(past.through_checkpoint, "90");
  const early = await setup({ first: "104", receipts: "115", market: "114", presale: "110", presale_id: "sale" }).page();
  assert.equal(early.first_checkpoint, "104");
  assert.equal(early.through_checkpoint, "110");
  assert.deepEqual(early.gaps, ["receipts_lag", "market_lag", "presale_lag", "early_history"]);
  const cap = await setup({ market: "500000", receipts: "500000" }).page({ ...request, map_checkpoint: "500000" });
  assert.equal(cap.through_checkpoint, "100100");
  assert.deepEqual(cap.gaps, ["window_limit"]);
  assert.deepEqual((await setup({}, []).page()).gaps, ["checkpoint_history_missing"]);
  assert.equal((await setup().page()).status, "covered");
  assert.deepEqual((await setup().page()).gaps, []);
});

test("continuations preserve skipped receipts, pin the cut and reject changed membership or windows", async () => {
  const api = setup({}, Array.from({ length: 51 }, (_, n) => ({
    event: null, key: "a:" + n, checkpoint: "105", tx_slot: "1", action: n ? "skip" : "unknown",
  })));
  const first = await api.page();
  assert.deepEqual(first.events, []);
  assert.deepEqual(first.gaps, ["unclassified_movements"]);
  assert.ok(first.next);
  const continuation = { ...request, before: first.next };
  assert.equal((await api.post({ ...continuation, wallets: [address(5)] })).status, 400);
  assert.equal((await api.post({ ...continuation, after_checkpoint: "101" })).status, 400);
  assert.equal((await api.post({ ...continuation, map_checkpoint: "121" })).status, 400);
  assert.equal((await setup({ receipts: "110" }).post(continuation)).status, 400);
});
