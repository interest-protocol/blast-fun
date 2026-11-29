import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { saleDetailsHinted } from "#web/lib/query/invalidate.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

// This fails if Following or Watchlist leave a sale's raise on their 60 s poll, or read a sale that can no longer take commits.
test("a personal list's open sale takes its raise and backers from its shared public row, read again when the hint bridge marks sales stale", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveSaleRows } = await import("./use-live-sale-rows");
  const listed = fixtureMarket(0);
  const sale = (raised: string, participants: number) => ({ start_ms: 0, end_ms: 1, raise_target: "20000000000", raised, participants });
  const open: HomeCoin = { ...listed, lifecycle: "open", sale: sale("1000000000", 3) };
  let raised = "2000000000";
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname !== "/api/social/home/coins") return Response.json({}, { status: 404 });
    reads.push(url.searchParams.getAll("presale").join(","));
    return Response.json({
      coins: [{ ...open, sale: sale(raised, 5) }], missing: [], clock_ms: 1, window: "24h",
      as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 }, pool_volumes: {},
    });
  });
  const shown: string[] = [];
  function Rows({ coins }: Readonly<{ coins: readonly HomeCoin[] }>) {
    const live = useLiveSaleRows(coins);
    shown.push(live.map((coin) => `${coin.lifecycle}:${coin.sale?.raised ?? "-"}:${coin.sale?.participants ?? "-"}`).join(" "));
    return null;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });

  await act(async () => root.render(withQueryClient(client, <Rows coins={[open, listed]} />)));
  await act(async () => settleQueries(client));
  assert.deepEqual(reads, [open.presale_id], "one read, for the open sale only");
  assert.equal(shown.at(-1), "open:2000000000:5 migrated:-:-");

  raised = "3000000000";
  // What the hint bridge invalidates on a plain activity hint (a commit names no sale).
  await act(async () => { await client.invalidateQueries(saleDetailsHinted(new Set(), false)); await settleQueries(client); });
  assert.equal(reads.length, 2);
  assert.equal(shown.at(-1), "open:3000000000:5 migrated:-:-");

  // An older answer never rolls the raise back below the list's own read.
  await act(async () => root.render(withQueryClient(client, <Rows coins={[{ ...open, sale: sale("4000000000", 6) }, listed]} />)));
  assert.equal(shown.at(-1), "open:4000000000:6 migrated:-:-");
});
