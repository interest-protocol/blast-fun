import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { currentWalletSync } from "../../portfolio/portfolio-model.ts";

installTestDom();
const { QueryClient } = await import("@tanstack/react-query");
const { portfolioQuery } = await import("../../queries");
const { warmHoldings } = await import("./warm-holdings.ts");
const token = async () => null;
const address = "0x" + "1".repeat(64);

for (const order of ["full first", "summary first", "newer summary", "cancelled"]) {
  test("cold holdings pair: " + order, async t => {
    const client = new QueryClient();
    const summary = portfolioQuery(token, undefined, true, address);
    const full = portfolioQuery(token, undefined, false, address);
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    t.after(() => { first.resolve(); second.resolve(); client.clear(); });
    const requests: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://blast.test");
      assert.equal(url.searchParams.get("wallet"), address);
      const isSummary = url.searchParams.get("view") === "summary";
      requests.push(isSummary ? "summary" : "full");
      await (isSummary === (order === "summary first") ? first : second).promise;
      return Response.json({
        balances: { sui: { atoms: "1", usd: null }, usdc: { atoms: "0", usd: null } },
        positions: [], commitments: null, coins: [], vesting: null, totals: null, trend: null, prices_as_of_ms: null,
        unavailable: [], wallet_sync: { checkpoint: isSummary && order === "newer summary" ? "101" : "100", as_of_ms: 100, status: "ready" },
      });
    });
    const waiting = client.prefetchQuery(summary);
    const paired = warmHoldings(client, token, address);
    assert.ok(paired);
    assert.equal(warmHoldings(client, token, address), undefined);
    first.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, ["summary", "full"]);
    assert.equal(client.getQueryData(full.queryKey), undefined);
    if (order === "cancelled") await client.cancelQueries();
    second.resolve();
    await Promise.all([waiting, paired]);
    if (order === "cancelled") {
      assert.equal(client.getQueryData(full.queryKey), undefined);
      return;
    }
    const result = client.getQueryState(full.queryKey)!;
    const snapshot = client.getQueryState(summary.queryKey)!;
    assert.ok(result.data && snapshot.data);
    assert.ok(result.dataUpdatedAt >= snapshot.dataUpdatedAt);
    assert.equal(currentWalletSync(snapshot.data, result.data), order !== "newer summary");
    assert.equal(currentWalletSync(null, result.data), false);
    assert.equal(warmHoldings(client, token, address), undefined);
    assert.equal(requests.length, 2);
  });
}
