import assert from "node:assert/strict";
import test from "node:test";
import { BLAST_V1_COINS, INDEXED_POOL_COINS, indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { DEFAULT_CHART_CONTROLS } from "#web/components/launchpad/chart/chart-model.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom, recordAnimations, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { legacyCoinMarketQuery } from "./bonding-client.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";

test("V1 discovery reads refresh FDV and details while the price waits for its stream", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = BLAST_V1_COINS[2];
  const market = Promise.withResolvers<void>();
  let price = "0.000012";
  let fdv = "24000.00";
  const homeAsOf = Date.now();
  const fdvAsOfMs = homeAsOf - 20_000;
  let unavailable = false;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/social/home/coins") return Response.json({
      coins: [{ ...fixtureMarket(0), presale_id: null, coin_type: coin.coinType, name: coin.name, symbol: coin.symbol, fdv_usd: null }],
      missing: [], clock_ms: homeAsOf, window: "24h", as_of: { checkpoint: 1, timestamp_ms: homeAsOf, lag_ms: 0 },
    });
    if (url.pathname !== "/api/launchpad/discovery") return Response.json({}, { status: 404 });
    assert.equal(url.searchParams.get("catalog"), "graduated");
    assert.equal(url.searchParams.has("cursor"), false);
    reads++;
    await market.promise;
    if (unavailable) return Response.json({}, { status: 503 });
    return Response.json({
      view: "graduated",
      section: { state: "available", data: { rows: [], nextCursor: "fixture-next" }, provenance: { source: "blast-infra", network: null, deployment: null, checkpoint: null, timestampMs: null, observedAt: Date.now(), lagMs: null } },
      legacyMarket: { [coin.coinType]: { price, description: "The Blast Bots coin.", totalSupplyAtoms: "1000000000000000000", feeRate: 3000, fdvAsOfMs: reads > 1 ? fdvAsOfMs : undefined } },
      legacyFdvUsd: { [coin.coinType]: fdv },
    });
  });

  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client,
    <LegacyCoinScreen {...coin} chart={<div>Coin chart</div>} trade={null} />,
  )));
  assert.match(container.querySelector("h1")?.textContent ?? "", /OurBlastBot/);
  assert.match(container.textContent ?? "", /Coin chart/);
  assert.doesNotMatch(container.textContent ?? "", /\$24K/);

  await act(async () => { market.resolve(); await settleQueries(client); });
  assert.match(container.textContent ?? "", /Current pool price—.*FDV\$24K/);
  const marketOverview = () => container.querySelector('[aria-label="Market overview"]');
  const fdvFact = () => [...(marketOverview()?.querySelectorAll("dt") ?? [])].find((dt) => dt.textContent === "FDV")?.parentElement;
  assert.equal(marketOverview()?.getAttribute("data-timing-state"), "settled");
  assert.equal(marketOverview()?.getAttribute("data-timing-as-of"), String(homeAsOf));
  assert.equal(fdvFact()?.getAttribute("data-timing-state"), "pending");
  assert.equal(fdvFact()?.hasAttribute("data-timing-as-of"), false);
  assert.match(container.textContent ?? "", /The Blast Bots coin\..*Total supply1,000,000,000.*Pool trading fee0\.3%/);

  assert.equal(reads, 1);
  const { queryKey } = legacyCoinMarketQuery();
  const refresh = () => act(async () => { await client.refetchQueries({ queryKey }); await settleQueries(client); });
  unavailable = true;
  await refresh();
  assert.doesNotMatch(container.textContent ?? "", /0\.0₄12SUI|FDV\$24K/);
  assert.match(container.textContent ?? "", /The Blast Bots coin\./);

  unavailable = false;
  price = "0.000017";
  fdv = "34000.00";
  await refresh();
  assert.match(container.textContent ?? "", /Current pool price—.*FDV\$34K/);
  assert.equal(fdvFact()?.getAttribute("data-timing-state"), "settled");
  assert.equal(fdvFact()?.getAttribute("data-timing-as-of"), String(fdvAsOfMs));
});

test("JustOneSui shows its on-chain description and project links with the shared market header", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coinType = "0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP";
  const coin = indexedPoolCoin(coinType)!;
  let description = 'Just One Sui, the community coin of Sui||{"telegram":"https://t.me/justonesuicto","twitter":"https://x.com/just1sui","website":"https://justonesui.com"}';
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => String(input).startsWith("/api/launchpad/discovery") ? Response.json({
    view: "graduated",
    section: { state: "available", data: { rows: [], nextCursor: null }, provenance: { source: "blast-infra", network: null, deployment: null, checkpoint: null, timestampMs: null, observedAt: Date.now(), lagMs: null } },
    legacyMarket: { [coinType]: { price: "0.162", description } },
    legacyFdvUsd: { [coinType]: "240000.00" },
  }) : Response.json({}, { status: 404 }));
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });

  await act(async () => root.render(withQueryClient(client,
    <LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} verifiedCommunity />,
  )));
  await act(async () => settleQueries(client));
  assert.match(container.textContent ?? "", /Current pool price—.*FDV\$240K/);
  const about = [...container.querySelectorAll("section")].find((section) => section.querySelector("h2")?.textContent === "About");
  assert.equal(about?.querySelector("p")?.textContent, "Just One Sui, the community coin of Sui");
  assert.deepEqual([...about?.querySelectorAll("a") ?? []].map((link) => [link.textContent, link.href]), [
    ["Telegram", "https://t.me/justonesuicto"],
    ["X", "https://x.com/just1sui"],
    ["Website", "https://justonesui.com/"],
  ]);

  description = 'Still a description||{"telegram":"javascript:alert(1)","twitter":"https://x.com@elsewhere.example","website":"https://"}';
  await act(async () => client.invalidateQueries({ queryKey: legacyCoinMarketQuery().queryKey }));
  await act(async () => settleQueries(client));
  assert.equal(about?.textContent, "AboutStill a description");
  assert.equal(about?.querySelector("a"), null);
});

test("a refused V1 candle read shows its diagnostic and skips retries without AbortSignal.any", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { PoolChart } = await import("../coins/PoolChart.tsx");
  const any = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
  Object.defineProperty(AbortSignal, "any", { ...any, value: undefined });
  t.after(() => Object.defineProperty(AbortSignal, "any", any));
  const coin = BLAST_V1_COINS[0];
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), window.location.origin);
    assert.match(pathname, /^\/api\/launchpad\/market\/pools\/.*\/candles$/);
    assert.ok(init?.signal);
    reads++;
    return Response.json({ error: { code: "not_found", message: "Untrusted upstream text" } }, {
      status: 404,
      headers: { "X-Request-Id": "v1-candles-fixture", "Retry-After": "90" },
    });
  });

  const client = createTestQueryClient({ queries: { retry: shouldRetry } });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => {
    root.render(withQueryClient(client, <PoolChart poolKey={`cetus:${"0x" + "a".repeat(64)}`} symbol={coin.symbol} decimals={coin.decimals} initialControls={DEFAULT_CHART_CONTROLS} />));
  });
  await act(async () => settleQueries(client));
  const alert = container.querySelector('[role="alert"]');
  assert.match(alert?.textContent ?? "", /Code: not_found\. Reference: v1-candles-fixture\./);
  assert.doesNotMatch(alert?.textContent ?? "", /Untrusted upstream text/);
  const error = client.getQueryCache().find({ queryKey: ["pool-candles"], exact: false })?.state.error;
  assert.ok(error);
  assert.equal(Reflect.get(error, "httpStatus"), 404);
  assert.equal(Reflect.get(error, "retryAfterSeconds"), 90);
  assert.equal(reads, 1);
});

test("a tracked coin shows completed pool swaps with exact coin and SUI amounts while trading is off", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = indexedPoolCoin("0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP")!;
  const [venue, poolId] = coin.poolKey.split(":");
  const pending = Promise.withResolvers<void>();
  const digest = "FvFRVLsgYqA3DyDLNaiqFP77Z5UuVrFfYyRzpLEHEwZh";
  const trader = `0x${"5".repeat(64)}`;
  const swap = {
    pool_key: coin.poolKey, venue, kind: "swap", side: "sell", cursor: "28:2:0:0",
    digest, trader, timestamp_ms: 1790338175000, meme_amount: "1234567", quote_amount: "2500000000",
    venue_swap: { amount_in: "1234567", amount_out: "2500000000", ref_amount: "0", before_sqrt_price: "2", after_sqrt_price: "1", a_to_b: true },
    volume_usd: null, price: null, inputs: null, market_cap: null,
  };
  const provenance = { network: "mainnet", deployment_fingerprint: null, checkpoint: 28, timestamp_ms: 1790338175000, observed_ms: 1790338175000, lag_ms: 0 };
  let reply = Response.json({ trades: [], provenance });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname !== `/api/launchpad/market/pools/${venue}/${poolId}/trades` || url.search !== "?limit=20") return Response.json({}, { status: 404 });
    await pending.promise;
    return reply.clone();
  });

  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} />,
  )));
  assert.match(container.textContent ?? "", /Reading trades/);
  assert.doesNotMatch(container.textContent ?? "", /No swaps indexed yet|Holders|Launch activity/);
  await act(async () => { pending.resolve(); await settleQueries(client); });
  assert.match(container.textContent ?? "", /No swaps indexed yet/);

  const refresh = () => act(async () => { await client.invalidateQueries(); await settleQueries(client); });
  reply = Response.json({ trades: [{ ...swap, pool_key: BLAST_V1_COINS[0].poolKey }], provenance });
  await refresh();
  assert.match(container.textContent ?? "", /Trades couldn’t load/);
  reply = Response.json({ trades: [swap], provenance });
  const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Try again");
  assert.ok(retry);
  await act(async () => { retry.click(); await settleQueries(client); });
  const row = container.querySelector('ol[aria-label="Recent trades"] li');
  assert.match(row?.textContent ?? "", /Sell/);
  assert.ok(row?.querySelector('[aria-label="Inspect full ONE amount: 1.234567 ONE"]'));
  assert.ok(row?.querySelector('[aria-label="Inspect full SUI amount: 2.5 SUI"]'));
  assert.ok(row?.querySelector(`[aria-label="Inspect full trader address: ${trader}"]`));
  // The trader's face opens the wallet on the explorer; the trade opens its transaction.
  assert.ok(row?.querySelector(`a[href="https://suiscan.xyz/mainnet/account/${trader}"]`));
  const link = row?.querySelector<HTMLAnchorElement>(`a[href="https://suiscan.xyz/mainnet/tx/${digest}"]`);
  assert.ok(link);
  reply = Response.json({}, { status: 503 });
  await refresh();
  assert.equal(container.querySelector('ol[aria-label="Recent trades"] li'), row);
  assert.doesNotMatch(container.textContent ?? "", /Trade updates delayed|Trades couldn’t load/);
  t.mock.method(link, "matches", (selector: string) => selector === ":focus-visible");
  await act(async () => link.focus());
  assert.equal(document.activeElement, link);
  reply = Response.json({ trades: [], provenance });
  await refresh();
  assert.equal(document.activeElement, link);
  await act(async () => link.blur());
  assert.match(container.textContent ?? "", /No swaps indexed yet/);
});

test("the SUI page renders its chart, trades from both pools priced in USDC, and the swap", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const sui = indexedPoolCoin("0x2::sui::SUI")!;
  const trade = (poolKey: string, cursor: string, checkpoint: number) => ({
    pool_key: poolKey, venue: poolKey.split(":")[0], kind: "swap", side: "buy", cursor, trader: `0x${"a".repeat(64)}`,
    digest: checkpoint === 40 ? "FvFRVLsgYqA3DyDLNaiqFP77Z5UuVrFfYyRzpLEHEwZh" : "FvFRVLsgYqA3DyDLNaiqFP77Z5UuVrFfYyRzpLEHEwZi",
    timestamp_ms: 1790338175000 + checkpoint * 1000, meme_amount: "1000000000", quote_amount: "3000000",
    venue_swap: { amount_in: "3000000", amount_out: "1000000000", ref_amount: poolKey.startsWith("cetus:") ? "0" : null, before_sqrt_price: "1", after_sqrt_price: "2", a_to_b: true },
    volume_usd: null, price: null, inputs: null, market_cap: null,
  });
  const seen: string[] = [];
  const bluefin = Promise.withResolvers<void>();
  let bluefinUnavailable = true;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    seen.push(url.pathname);
    const [poolKey, rows] = url.pathname.includes("/cetus/")
      ? [sui.poolKeys[0], [trade(sui.poolKeys[0], "40:1:0:0", 40)]]
      : url.pathname.includes("/bluefin/") ? [sui.poolKeys[1]!, [trade(sui.poolKeys[1]!, "41:1:0:0", 41)]] : [null, null];
    if (!poolKey) return Response.json({}, { status: 404 });
    if (url.pathname.includes("/bluefin/")) {
      await bluefin.promise;
      if (bluefinUnavailable) return Response.json({}, { status: 503 });
    }
    const now = Date.now();
    return Response.json({ provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 41, timestamp_ms: now - 400, observed_ms: now, lag_ms: 400 }, trades: rows });
  });
  const client = createTestQueryClient();
  // Another page already started the shared discovery read. Its pending FDV has no place on SUI.
  void client.prefetchQuery({ ...legacyCoinMarketQuery(), queryFn: () => new Promise<never>(() => {}) });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client,
    <LegacyCoinScreen {...sui} legacy={false} chart={<div>Coin chart</div>} trade={<div>Swap form</div>} />,
  )));
  assert.doesNotMatch(container.textContent ?? "", /FDV/);
  await act(async () => client.cancelQueries({ queryKey: legacyCoinMarketQuery().queryKey }));
  const tradeRows = () => [...container.querySelectorAll('ol[aria-label="Recent trades"] li')];
  await act(async () => { await waitFor(() => tradeRows().length === 1, "Cetus trade while Bluefin is pending", 2_000); });
  assert.equal(tradeRows()[0]?.querySelector("time")?.getAttribute("datetime"), new Date(1790338175000 + 40_000).toISOString());
  assert.doesNotMatch(container.textContent ?? "", /Trade updates delayed/);
  await act(async () => { bluefin.resolve(); await settleQueries(client); });
  assert.equal(tradeRows().length, 1, "a failed secondary read keeps the primary trade visible");
  assert.doesNotMatch(container.textContent ?? "", /Trade updates delayed|Trades couldn’t load/);
  bluefinUnavailable = false;
  await act(async () => { await client.refetchQueries(); await settleQueries(client); });
  const text = container.textContent ?? "";
  assert.match(text, /Coin chart/);
  assert.match(text, /Swap form/);
  assert.doesNotMatch(text, /Graduated/);
  assert.equal(seen.some((path) => path.includes("/discovery")), false, "SUI reads no V1 discovery market");
  assert.equal(seen.some((path) => path.startsWith("/api/social/home/coins")), false, "Home lists no SUI row to read");
  assert.ok(seen.some((path) => path.includes("/cetus/")) && seen.some((path) => path.includes("/bluefin/")));
  assert.ok(seen.some((path) => path.includes(sui.poolKeys[0].split(":")[1]!)) && seen.some((path) => path.includes(sui.poolKeys[1]!.split(":")[1]!)), "both allowlisted pools are read");
  const rows = tradeRows();
  assert.equal(rows.length, 2, `both pools' swaps are listed: ${text}`);
  // Newest first across pools: the Bluefin swap (checkpoint 41) above the Cetus swap (40).
  const times = rows.map((row) => row.querySelector("time")?.getAttribute("datetime"));
  assert.deepEqual(times, [new Date(1790338175000 + 41_000).toISOString(), new Date(1790338175000 + 40_000).toISOString()]);
});

test("a fresh secondary WAL swap updates the tape and Solid once while history is pending", { timeout: 12_000 }, async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const { poolTradesKey } = await import("../coins/indexed-pool-live.ts");
  const live = installLiveSocket();
  const animations = recordAnimations();
  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", () => ({ top: 4, bottom: 26, left: 4, right: 80 }));
  const wal = indexedPoolCoin(INDEXED_POOL_COINS.find((coin) => coin.symbol === "WAL")!.coinType)!;
  const [primary, secondary] = wal.poolKeys;
  assert.ok(primary && secondary);
  const history = Promise.withResolvers<void>();
  const at = Date.now();
  const provenance = (checkpoint: number) => ({
    network: "mainnet", deployment_fingerprint: null, checkpoint, timestamp_ms: at, observed_ms: at, lag_ms: 0,
  });
  const swap = {
    pool_key: secondary, venue: "cetus", kind: "swap", side: "buy", cursor: "42:1:0:0",
    digest: "FvFRVLsgYqA3DyDLNaiqFP77Z5UuVrFfYyRzpLEHEwZi", trader: "0x" + "a".repeat(64),
    timestamp_ms: at, meme_amount: "1000000000", quote_amount: "2500000000",
    venue_swap: { amount_in: "2500000000", amount_out: "1000000000", ref_amount: "0", before_sqrt_price: "1", after_sqrt_price: "2", a_to_b: false },
    volume_usd: null, price: null, inputs: null, market_cap: null,
  };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input) === LIVE_TICKET_PATH) return liveTicket();
    const url = new URL(String(input), window.location.origin);
    if (url.pathname.endsWith("/" + primary.split(":")[1] + "/trades")) return Response.json({ trades: [], provenance: provenance(41) });
    if (!url.pathname.endsWith("/" + secondary.split(":")[1] + "/trades")) return new Response(null, { status: 404 });
    await history.promise;
    return Response.json({ trades: [swap], provenance: provenance(42) });
  });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { history.resolve(); await act(async () => root.unmount()); client.clear(); live.restore(); });
  await act(async () => root.render(withQueryClient(client,
    <LiveScreen enabled><LegacyCoinScreen {...wal} chart={null} trade={null} legacy={false} /></LiveScreen>,
  )));
  const socket = await waitFor(() => live.sockets[0], "WAL socket", 5_000);
  await act(async () => socket.emit("hint", { type: "hello", provenance: provenance(41), set: true }));
  if (!socket.query.getAll("pool").includes(secondary)) {
    const topics = await waitFor(() => socket.sets().at(-1), "WAL pool set", 5_000);
    assert.deepEqual(new Set(topics.pools), new Set([primary, secondary]));
    await act(async () => socket.answerSet());
  } else {
    assert.deepEqual(new Set(socket.query.getAll("pool")), new Set([primary, secondary]));
  }
  assert.deepEqual(live.sockets, [socket], "both WAL pools use one socket");
  const frame = {
    type: "trade", cursor: swap.cursor, checkpoint: 42, timestamp_ms: at, provenance: provenance(42),
    summary: { coin: wal.coinType }, trade: swap,
  };
  const rows = () => container.querySelectorAll('ol[aria-label="Recent trades"] li');
  const pill = () => container.querySelector('[data-solid-activity="buy"]');
  const flashes = () => animations.all.filter((animation) => animation.target.parentElement === pill());
  await act(async () => {
    socket.emit("status", { state: "live", pool_key: secondary, checkpoint: 41, cursor: "41:0:0:0", provenance: provenance(41) });
    socket.emit("market", frame);
  });
  assert.equal(rows().length, 1, "the streamed row is visible before either secondary history read completes");
  assert.match(pill()?.textContent ?? "", /\+2\.5\sSUI/);
  assert.equal(flashes().length, 1, "the foreground trade flashes once");
  await act(async () => {
    history.resolve();
    await waitFor(() => client.getQueryState(poolTradesKey(secondary))?.status === "success", "the secondary trade history arrives", 2_000);
    socket.emit("market", frame);
  });
  assert.equal(rows().length, 1, "history and repeat receipt keep the same trade once");
  assert.match(pill()?.textContent ?? "", /\+2\.5\sSUI/);
  assert.equal(flashes().length, 1, "catch-up does not flash the amount again");
});

test("an ecosystem coin shows Home's 24h volume and FDV on first load, before any stats frame, and no holder count Home does not know", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  // Any tracked ecosystem coin: the first one that is not a Blast V1 coin.
  const coin = indexedPoolCoin(INDEXED_POOL_COINS.find((item) => item.category !== "Legacy")!.coinType)!;
  const volume = { usd: "316000.00", usd_complete: false };
  const home = {
    coins: [{
      ...fixtureMarket(0), lifecycle: "migrated", price_usd: "1.50", price_as_of_ms: Date.now(),
      presale_id: null, coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, holders: null, fdv_usd: "109030000.00",
      dex_volume: { ...volume, venues: { cetus: volume, bluefin: { usd: "0", usd_complete: true } } },
    }],
    missing: [], clock_ms: Date.now(), window: "24h" as const, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: { [coin.coinType]: null },
  };
  const homeRead = Promise.withResolvers<void>();
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname !== "/api/social/home/coins") return Response.json({}, { status: 404 });
    asked.push(...url.searchParams.getAll("presale"));
    assert.equal(url.searchParams.get("dex_volume"), "1");
    await homeRead.promise;
    return Response.json(home);
  });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} />)));
  const overview = () => container.querySelector('[aria-label="Market overview"]')?.textContent ?? "";
  // Pending: the volume keeps its place with a skeleton, never a made-up zero.
  assert.doesNotMatch(overview(), /\$0/);
  await act(async () => { homeRead.resolve(); await settleQueries(client); });
  assert.deepEqual(asked, [coin.coinType]);
  assert.match(overview(), /FDV\$109\.03M/);
  // Home sends holders null for tracked coins: no figure, never 0.
  assert.doesNotMatch(overview(), /Holders/);
  assert.match(overview(), /Volume 24h\$316K\+/);
  const key = coinsByIdsQuery([coin.coinType], "24h", undefined, true).queryKey;
  await act(async () => {
    client.setQueryData(key, {
      ...home,
      as_of: { ...home.as_of, checkpoint: 2, timestamp_ms: home.as_of.timestamp_ms + 2000 },
      coins: [{ ...home.coins[0], price_usd: null, fdv_usd: null }],
    });
  });
  const market = container.querySelector('[aria-label="Market overview"]');
  await waitFor(() => market?.querySelector('[data-timing-state="pending"]'), "retained FDV marked pending");
  assert.equal(market?.getAttribute("data-timing-state"), "settled");
  const retained = [...(market?.querySelectorAll("dt") ?? [])].find((dt) => dt.textContent === "FDV")?.parentElement;
  assert.ok(retained);
  assert.equal(retained.textContent, "FDV$109.03M");
  assert.equal(retained.getAttribute("data-timing-state"), "pending");
  assert.equal(retained.getAttribute("data-timing-as-of"), String(home.as_of.timestamp_ms));
});

test("a V1 coin page reads Graduated and goes back to Home's Graduated tab; an ecosystem coin page has no Graduated status and goes back Home", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const ecosystem = INDEXED_POOL_COINS.find((coin) => coin.category !== "Legacy")!;
  const screens = [
    ["V1", <LegacyCoinScreen key="v1" {...BLAST_V1_COINS[2]} chart={null} trade={null} />],
    ["ecosystem", <LegacyCoinScreen key="eco" {...indexedPoolCoin(ecosystem.coinType)!} chart={null} trade={null} legacy={false} />],
  ] as const;
  const seen = [];
  for (const [kind, screen] of screens) {
    const client = createTestQueryClient();
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(withQueryClient(client, screen)));
    const back = container.querySelector("a")!;
    back.remove();
    seen.push([kind, /Graduated/.test(container.textContent ?? ""), back.textContent, back.getAttribute("href")]);
    await act(async () => root.unmount());
    client.clear();
  }
  assert.deepEqual(seen, [
    ["V1", true, "Graduated", "/?stage=graduated"],
    ["ecosystem", false, "Home", "/"],
  ]);
});

test("only a V1 coin goes back to Home's Graduated tab; an ecosystem coin and SUI or USDC go back Home", async () => {
  const { poolCoinBackPlace } = await import("./coin-back-place.ts");
  assert.equal(poolCoinBackPlace(true, false), "graduated");
  assert.equal(poolCoinBackPlace(false, false), "home");
  assert.equal(poolCoinBackPlace(false, true), "home");
});

for (const symbol of ["DEEP", "WAL"]) {
  test(`${symbol} rejects another coin's streamed figures while its own read is pending`, async (t) => {
    const { document } = installTestDom();
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
    const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
    const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
    const live = installLiveSocket();
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
      String(input) === LIVE_TICKET_PATH ? liveTicket() : new Promise<Response>(() => {}),
    );
    const client = createTestQueryClient();
    const container = document.createElement("div");
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); client.clear(); live.restore(); });

    const coin = indexedPoolCoin(INDEXED_POOL_COINS.find((item) => item.symbol === symbol)!.coinType)!;
    await act(async () => root.render(withQueryClient(client,
      <LiveScreen enabled><LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} /></LiveScreen>,
    )));
    const overview = () => container.querySelector('[aria-label="Market overview"]')?.textContent ?? "";
    const socket = await waitFor(() => live.sockets.find((item) => item.query.getAll("pool").includes(coin.poolKey)), "coin socket", 5_000);
    const provenance = { network: "mainnet", deployment_fingerprint: null, checkpoint: 50, timestamp_ms: 100, observed_ms: 100, lag_ms: 0 };
    await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey, checkpoint: 50, cursor: "50:0:0:0", provenance }));
    const send = (frameCoin: string) => act(async () =>
      socket.emit("stats", {
        type: "coin_stats", coin: frameCoin, pool_key: coin.poolKey, checkpoint: 50,
        timestamp_ms: 100, cursor: "50:0:0:0", provenance,
        holders: 38, market: { fdv_usd: "11000.00" }, volume_24h: { usd: "22000" },
      }),
    );
    await send(BLAST_V1_COINS[0].coinType);
    assert.doesNotMatch(overview(), /Holders|\$11K|\$22K/);
    assert.match(overview(), /FDV0000Volume 24h0000/);
    await send(coin.coinType);
    assert.match(overview(), /FDV\$11K.*Holders38.*Volume 24h\$22K/);
  });
}
