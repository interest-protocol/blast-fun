import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { saleDetailsHinted } from "#web/lib/query/invalidate.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

// This fails if Following or Watchlist leave a sale's raise, backers or status on their 60 s poll, let either figure
// step back, or read a sale that can no longer take commits.
test("a personal list's open sale takes its raise, backers and status from its shared public row, read again when the hint bridge marks sales stale", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLiveSaleRows } = await import("./use-live-sale-rows");
  const listed = fixtureMarket(0);
  const sale = (raised: string, participants: number) => ({ start_ms: 0, end_ms: 1, raise_target: "20000000000", raised, participants });
  const open: HomeCoin = { ...listed, lifecycle: "open", sale: sale("1000000000", 3) }; // the list reads 1
  const B = 1_000_000_000n;
  let raised = 3n * B;
  let backers = 5;
  let lifecycle = "open";
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname !== "/api/social/home/coins") return Response.json({}, { status: 404 });
    reads.push(url.searchParams.getAll("presale").join(","));
    return Response.json({
      coins: [{ ...open, lifecycle, sale: sale(String(raised), backers), price_usd: "999", holders: 4242 }], missing: [], clock_ms: 1, window: "24h",
      as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 }, pool_volumes: {},
    });
  });
  const shown: string[] = [];
  const market: (HomeCoin | undefined)[] = [];
  function Rows({ coins }: Readonly<{ coins: readonly HomeCoin[] }>) {
    const live = useLiveSaleRows(coins);
    market.push(live[0]);
    shown.push(live.map((coin) => `${coin.lifecycle}:${coin.sale?.raised ?? "-"}:${coin.sale?.participants ?? "-"}`).join(" "));
    return null;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.createElement("div"));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });

  const hint = () => act(async () => { await client.invalidateQueries(saleDetailsHinted(new Set(), false)); await settleQueries(client); });
  const at = (units: bigint, count: number, stage = "open") => `${stage}:${units * B}:${count} migrated:-:-`;

  // The list reads 1; the edge then answers 3.
  await act(async () => root.render(withQueryClient(client, <Rows coins={[open, listed]} />)));
  await act(async () => settleQueries(client));
  assert.deepEqual(reads, [open.presale_id], "one read, for the open sale only");
  assert.equal(shown.at(-1), at(3n, 5));

  // An older edge answer (2, and fewer backers) never steps back below what was already shown.
  raised = 2n * B; backers = 4;
  await hint();
  assert.equal(reads.length, 2);
  assert.equal(shown.at(-1), at(3n, 5));

  // A new backer who joins with the raise unchanged still counts; each figure is kept on its own.
  raised = 3n * B; backers = 6;
  await hint();
  assert.equal(shown.at(-1), at(3n, 6));

  // The list's own read moves past the edge: 4 shows, backers stay at the highest seen.
  await act(async () => root.render(withQueryClient(client, <Rows coins={[{ ...open, sale: sale(String(4n * B), 4) }, listed]} />)));
  assert.equal(shown.at(-1), at(4n, 6));

  // The sale fills: its status flips with the number, from the same read, while the list still says open.
  lifecycle = "funded"; raised = 20n * B;
  await hint();
  assert.equal(reads.length, 4, "no extra request for the status");
  assert.equal(shown.at(-1), at(20n, 6, "funded"));
  assert.deepEqual([market.at(-1)?.price_usd, market.at(-1)?.holders], [open.price_usd, open.holders],
    "the public 24 h row brings only the sale's lifecycle and sale; market figures stay the list's");

  // An older answer from while it was open never takes the status back.
  lifecycle = "open"; raised = 3n * B;
  await hint();
  assert.equal(shown.at(-1), at(20n, 6, "funded"));

  // After the sale has ended its figures stand as read: refunds and claims may truly lower them.
  lifecycle = "funded"; raised = 19n * B; backers = 5;
  await hint();
  assert.equal(shown.at(-1), at(19n, 5, "funded"));
});

// This fails if a sale that lists on a personal list leaves its market cap on a dash with no re-read, asks every tab
// at the same instant, asks again on re-renders, hints or polls, or stays loading after its one re-read fails.
test("a sale that lists asks its list to read once, spread, and shows loading only until that read settles", async (t) => {
  const { document } = installTestDom();
  const { act, StrictMode } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useQuery } = await import("@tanstack/react-query");
  const { useListedRefresh, useLiveSaleRows } = await import("./use-live-sale-rows");
  const { CoinCard } = await import("./CoinCard");
  const { VIEWER_SPREAD_MS } = await import("../live-queries");
  const listed = fixtureMarket(0);
  const sale = { start_ms: 0, end_ms: 1, raise_target: "20000000000", raised: "1000000000", participants: 3 };
  const open: HomeCoin = { ...listed, lifecycle: "open", sale };
  let lifecycle = "open";
  t.mock.method(globalThis, "fetch", async () => Response.json({
    coins: [{ ...open, lifecycle, sale }], missing: [], clock_ms: 1, window: "24h",
    as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 }, pool_volumes: {},
  }));
  // The spread: half of VIEWER_SPREAD_MS here, run at once so the test does not wait.
  t.mock.method(Math, "random", () => 0.5);
  const spread: number[] = [];
  const realTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => {
    if (ms === VIEWER_SPREAD_MS / 2) { spread.push(ms); return realTimeout(run, 0); }
    return realTimeout(run, ms);
  }) as typeof setTimeout);
  const listKey = ["test-following-list"] as const;
  const requests: AbortSignal[] = [];
  let fail: (error: Error) => void = () => undefined;
  const host = document.createElement("div");
  function Rows({ coins }: Readonly<{ coins: readonly HomeCoin[] }>) {
    const live = useLiveSaleRows(coins);
    const read = useQuery({
      queryKey: listKey,
      refetchOnMount: false,
      staleTime: Infinity,
      queryFn: ({ signal }) => new Promise<readonly HomeCoin[]>((_, reject) => {
        requests.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        fail = reject;
      }),
    });
    const waiting = useListedRefresh(coins, live, read);
    const coin = live[0];
    return coin && <CoinCard coin={coin} window="1h" nowMs={0} trading={false} marketLoading={waiting.has(coin.presale_id ?? "")} />;
  }
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(listKey, [open]);
  const root = createRoot(host);
  const market = () => host.querySelector('[data-slot="coin-mcap"]');
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const hint = () => act(async () => { await client.invalidateQueries(saleDetailsHinted(new Set(), false)); });
  const tick = () => act(async () => { await new Promise((done) => realTimeout(done, 5)); });

  await act(async () => root.render(withQueryClient(client, <Rows coins={[open]} />)));
  await act(async () => settleQueries(client));
  assert.equal(requests.length, 0, "an open sale asks for nothing");
  assert.match(host.textContent ?? "", /raised/i);

  await act(async () => { void client.refetchQueries({ queryKey: listKey }); });
  assert.equal(requests.length, 1, "the older read is pending before the lifecycle hint");
  lifecycle = "migrated";
  await hint();
  await tick();
  await tick();
  assert.deepEqual(spread, [VIEWER_SPREAD_MS / 2], "the ask waits a random part of the viewer spread");
  assert.equal(requests.length, 2, "the listing asks for one fresh read despite the older pending read");
  assert.equal(requests[0]?.aborted, true);
  assert.ok(market()?.querySelector('[aria-label="Loading market cap"]'), "the market cap loads while that read runs");

  // More hints and re-renders while it runs: no new ask.
  await hint();
  await act(async () => root.render(withQueryClient(client, <Rows coins={[{ ...open }]} />)));
  assert.equal(requests.length, 2);

  // The read fails (or answers with the sale still open): loading ends, the dash shows, and nothing asks again.
  await act(async () => { fail(new Error("read failed")); });
  await waitFor(() => market()?.textContent === "—Market cap unknown", "the market cap fallback after the rejected read");
  await hint();
  await tick();
  assert.equal(requests.length, 2);

  // Come back to the same stale list after the read failed. The tab has already spent its one read.
  await act(async () => root.render(null));
  await act(async () => root.render(withQueryClient(client, <StrictMode><Rows coins={[open]} /></StrictMode>)));
  await act(async () => settleQueries(client));
  await tick();
  assert.equal(requests.length, 2, "remounting a personal list does not repeat a listing read");
  assert.equal(market()?.textContent, "—Market cap unknown", "effect cleanup and remount cannot strand the placeholder");

  // Its next normal list read supplies the market cap for the selected window.
  const priced = { ...listed, mobile_market: { market_cap_usd: "123.00", change_1h_bps: null } };
  await act(async () => root.render(withQueryClient(client, <Rows coins={[priced]} />)));
  assert.equal(market()?.textContent, "$123");
  assert.equal(requests.length, 2);
});
