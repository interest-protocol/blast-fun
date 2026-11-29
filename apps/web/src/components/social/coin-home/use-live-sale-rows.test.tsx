import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { saleDetailsHinted } from "#web/lib/query/invalidate.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

// This fails if Following or Watchlist leave a sale's raise, backers or status on their 60 s poll, let either figure
// step back, or read a sale that can no longer take commits.
test("a personal list's open sale takes its raise, backers and status from its shared public row, read again when the hint bridge marks sales stale", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveSaleRows } = await import("./use-live-sale-rows");
  const listed = fixtureMarket(0);
  const sale = (raised: string, participants: number) => ({ start_ms: 0, end_ms: 1, raise_target: "20000000000", raised, participants });
  const open: HomeCoin = { ...listed, lifecycle: "open", sale: sale("1000000000", 3) };
  let raised = "2000000000";
  let backers = 5;
  let lifecycle = "open";
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname !== "/api/social/home/coins") return Response.json({}, { status: 404 });
    reads.push(url.searchParams.getAll("presale").join(","));
    return Response.json({
      coins: [{ ...open, lifecycle, sale: sale(raised, backers) }], missing: [], clock_ms: 1, window: "24h",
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

  // A new backer who joins with the raise unchanged still counts.
  backers = 6;
  await act(async () => { await client.invalidateQueries(saleDetailsHinted(new Set(), false)); await settleQueries(client); });
  assert.equal(shown.at(-1), "open:3000000000:6 migrated:-:-");

  // An older answer never rolls either figure back below the list's own read, each compared on its own.
  await act(async () => root.render(withQueryClient(client, <Rows coins={[{ ...open, sale: sale("4000000000", 4) }, listed]} />)));
  assert.equal(shown.at(-1), "open:4000000000:6 migrated:-:-");

  // The sale fills: its status flips with the number, from the same read, while the list still says open.
  lifecycle = "funded";
  raised = "20000000000";
  await act(async () => { await client.invalidateQueries(saleDetailsHinted(new Set(), false)); await settleQueries(client); });
  assert.equal(reads.length, 4, "no extra request for the status");
  assert.equal(shown.at(-1), "funded:20000000000:6 migrated:-:-");
});
