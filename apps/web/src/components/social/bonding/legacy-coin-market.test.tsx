import assert from "node:assert/strict";
import test from "node:test";
import { use, type ReactElement } from "react";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { indexedPoolCoin, installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { SOCIAL_HOME_HOLDERS_PATH } from "@blast/core/web/contracts/coin-market.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { useWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { OwnTradeHistory } from "#web/components/charts/kline/chart-coin.ts";
import { DEFAULT_CHART_CONTROLS } from "#web/components/launchpad/chart/chart-model.ts";
import { priceQuery } from "#web/components/social/prices/price-client.ts";
import { shouldRetry } from "#web/lib/query/client.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installNoopCanvas, installTestDom, recordAnimations, recordClipboardWrites, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { legacyCoinMarketQuery } from "./bonding-client.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

const poolCoin = (symbol: string) => indexedPoolCoin(listedType(symbol))!;

test("a V1 coin opens its shared chart on market cap while circulating supply loads", async (t) => {
  const dom = installTestDom();
  installNoopCanvas(dom);
  const { document, window } = dom;
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const { PoolChart } = await import("../coins/PoolChart.tsx");
  const coin = poolCoin("OLDIE");
  const market = Promise.withResolvers<void>();
  const now = Date.now();
  const provenance = { source: "blast-infra", network: null, deployment: null, checkpoint: 1, timestampMs: now, observedAt: now, lagMs: 0 } as const;
  const { interval } = DEFAULT_CHART_CONTROLS;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname.endsWith("/candles")) return Response.json({
      provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1, timestamp_ms: now, observed_ms: now, lag_ms: 0 },
      interval, migration: null,
      candles: [{
        bucket_start: candleBucketStart(interval, now), interval, open: "1", high: "1", low: "1", close: "1",
        volume_quote: "1000000000", volume_meme: "1000000000", volume_usd: null, buys: 1, sells: 0, trades: 1,
      }],
    });
    if (url.pathname !== "/api/launchpad/discovery") return Response.json({}, { status: 404 });
    await market.promise;
    return Response.json({
      view: "graduated",
      section: { state: "available", data: { rows: [], nextCursor: null }, provenance },
      legacyMarket: { [coin.coinType]: { totalSupplyAtoms: "1000000000000", circulatingSupplyAtoms: "750000000000" } },
    });
  });
  const client = createTestQueryClient();
  client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: SUI_COIN_TYPE, window: "1h" }).queryKey, () => ({
    presale_id: null, coin_type: SUI_COIN_TYPE, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: now, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    container.remove();
    market.resolve();
    await act(async () => root.unmount());
    window.localStorage.removeItem("blast.coin-chart.unit");
    client.clear();
  });
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} trade={null} chart={
    <PoolChart poolKey={coin.poolKey} symbol={coin.symbol} decimals={coin.decimals} initialControls={DEFAULT_CHART_CONTROLS} />
  } />)));
  const heading = () => container.querySelector("h2")?.textContent;
  assert.equal(heading(), "Market cap");
  assert.equal(container.querySelector("[data-kline-plot]"), null);
  await act(async () => market.resolve());
  const unit = () => document.querySelector('[aria-label="Chart unit"]');
  // 750 circulating coins at $2 each. Total supply would yield $2,000.
  await waitFor(() => container.querySelector('[class*="marketPrice"] strong')?.textContent === "$1.5K", "the circulating market cap");
  // The unit sits on the desktop chart toolbar, one click away.
  await waitFor(unit, "chart unit picker", 2000);
  assert.equal(unit()?.querySelector('[role="radio"][aria-checked="true"]')?.textContent, "MCap");
  assert.match(container.querySelector("[data-kline-plot]")?.getAttribute("aria-label") ?? "", /market cap in USD/);
  const price = [...unit()?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []].find((button) => button.textContent === "Price");
  assert.ok(price);
  await act(async () => price.click());
  assert.match(heading() ?? "", /^Price/);
});

test("V1 discovery reads refresh FDV and details while the price waits for its stream", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = poolCoin("Visor");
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
  assert.match(container.querySelector("h1")?.textContent ?? "", /Blast Visor/);
  assert.match(container.textContent ?? "", /Coin chart/);
  assert.doesNotMatch(container.textContent ?? "", /\$24K/);

  await act(async () => { market.resolve(); await settleQueries(client); });
  assert.match(container.textContent ?? "", /Market cap—.*Price 00\.0K.*FDV\$24K/);
  const marketOverview = () => container.querySelector('[aria-label="Market overview"]');
  const fdvFact = () => [...(marketOverview()?.querySelectorAll("dt") ?? [])].find((dt) => dt.textContent === "FDV")?.parentElement;
  assert.equal(marketOverview()?.getAttribute("data-timing-state"), "settled");
  assert.equal(marketOverview()?.getAttribute("data-timing-as-of"), String(homeAsOf));
  assert.equal(fdvFact()?.getAttribute("data-timing-state"), "pending");
  assert.equal(fdvFact()?.hasAttribute("data-timing-as-of"), false);
  assert.match(container.textContent ?? "", /Total supply1B Visor.*About Blast VisorThe Blast Bots coin\./);
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === "Fees")?.click());
  assert.match(container.textContent ?? "", /Pool trading fee0\.3%/);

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
  assert.match(container.textContent ?? "", /Market cap—.*Price 00\.0K.*FDV\$34K/);
  assert.equal(fdvFact()?.getAttribute("data-timing-state"), "settled");
  assert.equal(fdvFact()?.getAttribute("data-timing-as-of"), String(fdvAsOfMs));
});

test("a pool coin shows its on-chain description and project links with the shared market header", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = poolCoin("SOLO");
  const { coinType } = coin;
  let description = 'Just One Coin, the community coin of Sui||{"telegram":"https://t.me/justonesuicto","twitter":"https://x.com/just1sui","website":"https://justonesui.com"}';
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
    <LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} />,
  )));
  await act(async () => settleQueries(client));
  assert.equal(container.querySelectorAll('button[aria-label^="Follow $"]').length, 1);
  assert.match(container.textContent ?? "", /Market cap—.*Price 00\.0K.*FDV\$240K/);
  const about = container.querySelector('section[aria-label="Coin details"]');
  assert.equal(about?.querySelector("p")?.textContent, "Just One Coin, the community coin of Sui");
  assert.deepEqual([...about?.querySelectorAll("a") ?? []].map((link) => [link.textContent, link.href]), [
    ["Telegram", "https://t.me/justonesuicto"],
    ["X", "https://x.com/just1sui"],
    ["Website", "https://justonesui.com/"],
  ]);

  description = 'Still a description||{"telegram":"javascript:alert(1)","twitter":"https://x.com@elsewhere.example","website":"https://"}';
  await act(async () => client.invalidateQueries({ queryKey: legacyCoinMarketQuery().queryKey }));
  await act(async () => settleQueries(client));
  assert.equal(about?.textContent, "About Just One CoinStill a description");
  assert.equal(about?.querySelector("a"), null);
});

test("a first-launchpad coin's Dev copies the full wallet from the phone's Coin details", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const matchMedia = window.matchMedia.bind(window);
  t.mock.method(window, "matchMedia", (query: string) => ({ ...matchMedia(query), matches: /max-width|width <=/.test(query) }));
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const copies = recordClipboardWrites(t);
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const coin = poolCoin("OLDIE");
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} chart={<div>Coin chart</div>} trade={null} />)));
  const details = [...container.querySelectorAll("button")].find((button) => button.textContent === "Coin details");
  assert.ok(details);
  await act(async () => details.click());
  assert.equal(details.getAttribute("aria-expanded"), "true");
  const dev = container.querySelector<HTMLButtonElement>('[data-coin-panel="open"] button[aria-label$="Copy dev wallet address"]');
  assert.ok(dev);
  await act(async () => dev.click());
  assert.deepEqual(copies, [coin.dev]);
});

test("a refused V1 candle read shows its diagnostic and skips retries without AbortSignal.any", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { PoolChart } = await import("../coins/PoolChart.tsx");
  const any = Object.getOwnPropertyDescriptor(AbortSignal, "any")!;
  Object.defineProperty(AbortSignal, "any", { ...any, value: undefined });
  t.after(() => Object.defineProperty(AbortSignal, "any", any));
  const coin = poolCoin("OLDIE");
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

function ChartTrades() {
  return <output aria-label="Chart trades">{useWalletTrades().map((row) => row.position).join(",")}</output>;
}

test("a tracked coin shows completed pool swaps with exact coin and SUI amounts while trading is off", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = poolCoin("SOLO");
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
  // Even when 60 small trades occupy the head and most of the next page, fill 25 visible rows.
  const wallet = (id: number) => "0x" + id.toString(16).padStart(64, "0");
  const history = Array.from({ length: 86 }, (_, i) => ({
    ...swap, trader: wallet(86 - i), volume_usd: i < 60 ? "0.12" : "12", cursor: "28:" + (86 - i) + ":0:0",
  }));
  let paging = false;
  const boundaries: string[] = [];
  let reply = Response.json({ trades: [], provenance });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (paging && url.pathname.endsWith("/trades")) {
      const cursor = url.searchParams.get("before");
      if (cursor) boundaries.push(cursor);
      const start = cursor ? history.findIndex(row => row.cursor === cursor) + 1 : 0;
      assert.ok(!cursor || start > 0);
      return Response.json({ trades: history.slice(start, start + Number(url.searchParams.get("limit"))), provenance });
    }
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
    <LegacyCoinScreen {...coin} chart={<ChartTrades />} trade={null} legacy={false} />,
  )));
  assert.deepEqual([...container.querySelectorAll('section[aria-label="Trading activity"] [role="tab"]')].map(tab => tab.textContent),
    ["Holders", "Trades", "Top traders", "Theses", "Vestings"]);
  assert.match(container.textContent ?? "", /Reading trades/);
  assert.doesNotMatch(container.textContent ?? "", /No recent trades|Launch activity/);
  await act(async () => { pending.resolve(); await settleQueries(client); });
  assert.match(container.textContent ?? "", /No recent trades/);

  const refresh = () => act(async () => { await client.invalidateQueries(); await settleQueries(client); });
  reply = Response.json({ trades: [{ ...swap, pool_key: poolCoin("OLDIE").poolKey }], provenance });
  await refresh();
  assert.match(container.textContent ?? "", /Trades couldn’t load/);
  reply = Response.json({ trades: [swap], provenance });
  const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Try again");
  assert.ok(retry);
  await act(async () => { retry.click(); await settleQueries(client); });
  assert.equal(container.querySelector('[aria-label="Chart trades"]')?.textContent, swap.cursor);
  const row = container.querySelector('ol[aria-label="Recent trades"] li');
  assert.match(row?.textContent ?? "", /Sell/);
  const summary = row?.querySelector<HTMLButtonElement>('button[aria-expanded]');
  assert.ok(summary);
  const writes = recordClipboardWrites(t);
  const copy = row?.querySelector<HTMLButtonElement>('button[aria-label$=". Copy wallet address"]');
  assert.ok(copy);
  await act(async () => copy.click());
  assert.deepEqual(writes, [trader]);
  assert.equal(summary.getAttribute("aria-expanded"), "false");
  assert.equal(document.querySelector('[role="dialog"]'), null);
  await act(async () => summary.click());
  assert.equal(summary.getAttribute("aria-expanded"), "true");
  assert.ok(row?.querySelector('[aria-label="Copy full SOLO amount: 1.234567 SOLO"]'));
  assert.ok(row?.querySelector('[aria-label="Copy full SUI amount: 2.5 SUI"]'));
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
  assert.equal(container.querySelector('[aria-label="Chart trades"]')?.textContent, "", "holding the tape does not freeze chart trades");
  await act(async () => link.blur());
  assert.equal(summary.getAttribute("aria-expanded"), "true", "the open receipt holds its trade");
  await act(async () => summary.click());
  assert.match(container.textContent ?? "", /No recent trades/);
  paging = true;
  await refresh();
  const count = () => container.querySelectorAll('ol[aria-label="Recent trades"] li').length;
  await waitFor(() => count() === 25, "loaded past the live and profile limits", 10000);
  const more = [...container.querySelectorAll("button")].find(button => button.textContent === "Show more");
  assert.ok(more);
  await act(async () => { more.click(); });
  await waitFor(() => count() === 26, "page through all indexed swaps");
  assert.ok(!container.textContent?.includes("Show more"));
  // The reader is scrolled back when a disconnected window arrives.
  const panel = container.querySelector<HTMLElement>('[data-activity-panel="trades"]')!;
  panel.scrollTop = 300;
  await act(async () => { panel.dispatchEvent(new window.Event("scroll")); });
  const missed = Array.from({ length: 30 }, (_, i) => ({
    ...swap, trader: wallet(116 - i), volume_usd: "12", cursor: "28:" + (116 - i) + ":0:0",
  }));
  const refreshHead = () => act(async () => { await client.invalidateQueries({ queryKey: ["indexed-pool-trades"] }); });
  history.unshift(missed[0]!, ...missed.slice(10, 26), ...missed.slice(27));
  await refreshHead();
  const latest = await waitFor(() => [...container.querySelectorAll("button")].find(button =>
    button.textContent?.includes("20 new trades")), "retain the reading position");
  assert.equal(count(), 26);
  await act(async () => { latest.click(); });
  await waitFor(() => count() === 46, "page across the disconnected window");
  // Same newest cursor. Nine late swaps appear in the new head, but swap
  // 90 is outside its 20 rows and requires a fresh read below cursor 116.
  const identities = () => [...panel.querySelectorAll('ol[aria-label="Recent trades"] li')]
    .map(row => row.textContent?.match(/Wallet ending ([0-9a-f]{4})/)?.[1]);
  const expected = () => history.filter(row => row.volume_usd === "12").map(row => row.trader.slice(-4));
  const loaded = expected();
  assert.deepEqual(identities(), loaded);
  const reads = () => boundaries.filter(cursor => cursor === missed[0]!.cursor).length;
  const priorReads = reads();
  assert.ok(priorReads);
  panel.scrollTop = 300;
  await act(async () => { panel.dispatchEvent(new window.Event("scroll")); });
  history.splice(0, 20, ...missed);
  await refreshHead();
  await waitFor(() => container.querySelector('[aria-label="Chart trades"]')?.textContent?.includes(missed[1]!.cursor), "chart receives late swaps");
  assert.deepEqual(identities(), loaded);
  panel.scrollTop = 0;
  await act(async () => { panel.dispatchEvent(new window.Event("scroll")); });
  await waitFor(() => reads() > priorReads, "reread the same cursor after recovery");
  await waitFor(() => count() === 50, "fill the gap after a disconnected window");
  const lastPage = [...container.querySelectorAll("button")].find(button => button.textContent === "Show more");
  assert.ok(lastPage);
  await act(async () => { lastPage.click(); });
  await waitFor(() => count() === 56, "all trades after reconnect");
  assert.deepEqual(identities(), expected());
  const recent = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === "Top traders");
  assert.ok(recent);
  await act(async () => recent.click());
  const board = container.querySelector('[role="tabpanel"]:not([hidden])');
  assert.doesNotMatch(board?.textContent ?? "", /Last 20 swaps|Fully priced wallets/);
  assert.ok(board?.querySelector("li [data-leg=buy], li [data-leg=sell]"));
  assert.equal(board?.querySelectorAll("ol li").length, 20);
  assert.ok(board?.querySelector(`a[href="https://suiscan.xyz/mainnet/account/${wallet(116)}"]`));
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
    <LegacyCoinScreen {...sui} legacy={false} chart={<ChartTrades />} trade={<div>Swap form</div>} />,
  )));
  assert.equal(container.querySelectorAll('button[aria-label="Follow $SUI"]').length, 1);
  assert.doesNotMatch(container.textContent ?? "", /FDV/);
  await act(async () => client.cancelQueries({ queryKey: legacyCoinMarketQuery().queryKey }));
  const tradeRows = () => [...container.querySelectorAll('ol[aria-label="Recent trades"] li')];
  const chartTrades = () => container.querySelector('[aria-label="Chart trades"]')?.textContent;
  await act(async () => { await waitFor(() => tradeRows().length === 1, "Cetus trade while Bluefin is pending", 2_000); });
  assert.equal(chartTrades(), "40:1:0:0", "the chart does not wait for the other pool");
  assert.equal(tradeRows()[0]?.querySelector("time")?.getAttribute("datetime"), new Date(1790338175000 + 40_000).toISOString());
  assert.doesNotMatch(container.textContent ?? "", /Trade updates delayed/);
  await act(async () => { bluefin.resolve(); await settleQueries(client); });
  assert.equal(tradeRows().length, 1, "a failed secondary read keeps the primary trade visible");
  assert.doesNotMatch(container.textContent ?? "", /Trade updates delayed|Trades couldn’t load/);
  bluefinUnavailable = false;
  await act(async () => { await client.refetchQueries(); await settleQueries(client); });
  const text = container.textContent ?? "";
  assert.equal(chartTrades(), "40:1:0:0", "the other pool’s swap does not appear on the chart");
  assert.match(text, /Swap form/);
  assert.doesNotMatch(text, /Graduated/);
  assert.equal(seen.some((path) => path.includes("/discovery")), false, "SUI reads no V1 discovery market");
  assert.equal(seen.some((path) => path.startsWith("/api/social/home/coins")), false, "its page needs no Home row");
  assert.ok(seen.some((path) => path.includes("/cetus/")) && seen.some((path) => path.includes("/bluefin/")));
  assert.ok(seen.some((path) => path.includes(sui.poolKeys[0].split(":")[1]!)) && seen.some((path) => path.includes(sui.poolKeys[1]!.split(":")[1]!)), "both allowlisted pools are read");
  const rows = tradeRows();
  assert.equal(rows.length, 2, `both pools' swaps are listed: ${text}`);
  // Newest first across pools: the Bluefin swap (checkpoint 41) above the Cetus swap (40).
  const times = rows.map((row) => row.querySelector("time")?.getAttribute("datetime"));
  assert.deepEqual(times, [new Date(1790338175000 + 41_000).toISOString(), new Date(1790338175000 + 40_000).toISOString()]);
});

/*
 * Neither tape test carries an outer `timeout`, and neither may get one back; `test/no-dom-test-timeout.test.ts`
 * holds the rule for every test that mounts a React root. Node has no default timeout, so one is always
 * a deliberate addition, and here it buys nothing: the waits are bounded by `waitFor`, which names what
 * it waited for.
 *
 * What it costs reaches past the test that carries it. When the budget runs out the runner stops
 * awaiting the body but never cancels it, so the body runs on and its `act` scopes interleave with the
 * next test's. React restores its scope depth to each scope's own entry value, so interleaving leaves
 * the counter at one with no scope open, and every later `act` believes it is nested and skips the
 * flush. Renders stop committing from there to the end of the process.
 *
 * The tape test below is where this bit: about 8.5 seconds of an idle box and far more of a busy one,
 * under the 12-second budget it once carried. A loaded machine failed it and the five tests after it,
 * while CI, with the box to itself, stayed green.
 */
test("a fresh swap in a coin's second pool updates the tape and Solid once while history is pending", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const { ChartLastTrade } = await import("#web/components/launchpad/chart/ChartLastTrade.tsx");
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const { poolTradesKey } = await import("../coins/indexed-pool-live.ts");
  const live = installLiveSocket();
  const animations = recordAnimations();
  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", () => ({ top: 4, bottom: 26, left: 4, right: 80 }));
  const bell = poolCoin("BELL");
  const [primary, secondary] = bell.poolKeys;
  assert.ok(primary && secondary);
  const history = Promise.withResolvers<void>();
  const at = Date.now();
  const provenance = (checkpoint: number) => ({
    network: "mainnet", deployment_fingerprint: null, checkpoint, timestamp_ms: at, observed_ms: at, lag_ms: 0,
  });
  const swap = {
    pool_key: secondary, venue: secondary.split(":")[0], kind: "swap", side: "buy", cursor: "42:1:0:0",
    digest: "FvFRVLsgYqA3DyDLNaiqFP77Z5UuVrFfYyRzpLEHEwZi", trader: "0x" + "a".repeat(64),
    timestamp_ms: at, meme_amount: "1000000000", quote_amount: "2500000000",
    // Only a Cetus swap carries a referral amount.
    venue_swap: { amount_in: "2500000000", amount_out: "1000000000", ref_amount: secondary.startsWith("cetus:") ? "0" : null, before_sqrt_price: "1", after_sqrt_price: "2", a_to_b: false },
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
    <LiveScreen enabled><LegacyCoinScreen {...bell} chart={<ChartLastTrade placement="candle" showAge />} trade={null} legacy={false} /></LiveScreen>,
  )));
  const socket = await waitFor(() => live.sockets[0], "coin socket", 5_000);
  await act(async () => socket.emit("hint", { type: "hello", provenance: provenance(41), set: true }));
  if (!socket.query.getAll("pool").includes(secondary)) {
    const topics = await waitFor(() => socket.sets().at(-1), "pool set", 5_000);
    assert.deepEqual(new Set(topics.pools), new Set([primary, secondary]));
    await act(async () => socket.answerSet());
  } else {
    assert.deepEqual(new Set(socket.query.getAll("pool")), new Set([primary, secondary]));
  }
  assert.deepEqual(live.sockets, [socket], "both pools use one socket");
  const frame = {
    type: "trade", cursor: swap.cursor, checkpoint: 42, timestamp_ms: at, provenance: provenance(42),
    summary: { coin: bell.coinType }, trade: swap,
  };
  const rows = () => container.querySelectorAll('ol[aria-label="Recent trades"] li');
  const pill = () => container.querySelector('[data-solid-activity="buy"]');
  const flashes = () => animations.all.filter((animation) => animation.target.parentElement === pill());
  await act(async () => {
    socket.emit("status", { state: "live", pool_key: secondary, checkpoint: 41, cursor: "41:0:0:0", provenance: provenance(41) });
    socket.emit("market", frame);
  });
  assert.equal(rows().length, 1, "the streamed row is visible before either secondary history read completes");
  assert.match(pill()?.textContent ?? "", /Buy 2\.50\sSUI/);
  assert.equal(flashes().length, 1, "the foreground trade flashes once");
  // On 2026-12-23 a listed coin named its last trade in the header while every other coin had it on the chart.
  assert.equal(container.querySelectorAll("[data-chart-last-trade]").length, 1);
  assert.ok(container.querySelector('button[aria-label^="Share"]'), "a listed coin shares the same card as a launched one");
  await act(async () => {
    history.resolve();
    await waitFor(() => client.getQueryState(poolTradesKey(secondary))?.status === "success", "the secondary trade history arrives", 2_000);
    socket.emit("market", frame);
  });
  assert.equal(rows().length, 1, "history and repeat receipt keep the same trade once");
  assert.match(pill()?.textContent ?? "", /Buy 2\.50\sSUI/);
  assert.equal(flashes().length, 1, "catch-up does not flash the amount again");
});


test("the shared tape keeps canonical fills and quietly recovers a pinned fill between coverage windows", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const { ChartLastTrade } = await import("#web/components/launchpad/chart/ChartLastTrade.tsx");
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const { poolTradesKey } = await import("../coins/indexed-pool-live.ts");
  const { installLiveSocket, LIVE_TICKET_PATH, liveTicket } = await import("#web/test/fixtures/lib/live-socket.testing.ts");
  const bell = poolCoin("BELL");
  const brook = poolCoin("BROOK");
  const live = installLiveSocket();
  const animations = recordAnimations();
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  // As on the site. Without it every amount searches the whole document for the page's root on every draw: 53 of this
  // test's 77 seconds on 2026-12-25, enough to run its waits out on a busy machine.
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
    live.restore();
  });

  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", () => ({ top: 4, bottom: 26, left: 4, right: 80 }));
  const provenance = (checkpoint: number) => ({
    network: "mainnet", deployment_fingerprint: null, checkpoint, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0,
  });
  const digest = "DC454wg1E3fBwRQA5DWQea5suEPb2JoekuQeNEj3AeDw";
  const sender = "0x" + "a".repeat(64);
  const primary = bell.poolKey;
  const secondary = `bluefin:0x${"3".repeat(64)}` as const;
  const earlier = {
    pool_key: primary, venue: "cetus", kind: "swap", side: "buy", cursor: "39:1:0:0",
    digest, trader: sender, timestamp_ms: Date.now() - 3_000, meme_amount: "1000000000",
    quote_amount: "2500000000", volume_usd: "12", price: null, inputs: null, market_cap: null,
    venue_swap: { amount_in: "2500000000", amount_out: "1000000000", ref_amount: "0", before_sqrt_price: "1", after_sqrt_price: "2", a_to_b: false },
  };
  const shared = (checkpoint: number, quoteAmount: string, timestamp = Date.now()) => ({
    coin_type: bell.coinType, cursor: [checkpoint, 1, 0, 0].join(":"), timestamp_ms: timestamp,
    venue: "bluefin", pool_id: "0x" + "3".repeat(64), digest, sender,
    side: "sell", base_amount: "1000000000", quote_type: brook.coinType, quote_amount: quoteAmount, usd_value: "12",
  });
  const gap = { ...earlier, cursor: "45:1:0:0", quote_amount: "4250000000" };
  const alternate = { ...earlier, cursor: "42:1:1:0", quote_amount: "9500000000" };
  const markedAlternate = {
    ...earlier, pool_key: secondary, venue: "bluefin", cursor: "47:1:1:0",
    quote_amount: "9750000000", venue_swap: { ...earlier.venue_swap, ref_amount: null }, coin_swap_alternate: true,
  };
  let history: { checkpoint: number; rows: (typeof earlier | typeof markedAlternate)[] } = { checkpoint: 39, rows: [earlier] };
  const poolReads: string[] = [];
  const busyPage = Array.from({ length: 20 }, (_, i) => ({ ...earlier, cursor: `46:${20 - i}:0:0` }));
  let behindGapReads = 0;
  const delayedPool = Promise.withResolvers<void>();
  let blockSecondary = false;
  let waitingForSecondary = false;
  let refuseGapRead = true;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input) === LIVE_TICKET_PATH) return liveTicket();
    const url = new URL(String(input), window.location.origin);
    if (!url.pathname.endsWith("/trades")) return new Response(null, { status: 404 });
    poolReads.push(url.pathname);
    if (blockSecondary && url.pathname.endsWith("/" + secondary.split(":")[1] + "/trades")) {
      waitingForSecondary = true;
      await delayedPool.promise;
    }
    if (url.pathname.endsWith("/" + primary.split(":")[1] + "/trades") && url.searchParams.get("at") === "45" && behindGapReads < 2) {
      behindGapReads++;
      return Response.json({ trades: [earlier], provenance: provenance(39) });
    }
    if (refuseGapRead && url.pathname.endsWith("/" + primary.split(":")[1] + "/trades") && url.searchParams.get("at") === "45")
      return Response.json({}, { status: 503 });
    const before = url.searchParams.get("before");
    const page = history.checkpoint === 46 && !before ? busyPage : history.rows;
    const rows = page.filter((row) => url.pathname.endsWith("/" + row.pool_key.split(":")[1] + "/trades")
      && (!before || Number(row.cursor.split(":")[0]) < Number(before.split(":")[0])));
    return Response.json({ trades: rows, provenance: provenance(history.checkpoint) });
  });
  await act(async () => root.render(withQueryClient(client,
    <LiveScreen enabled><LegacyCoinScreen {...bell} poolKeys={[primary, secondary]} chart={<><ChartTrades />
      <ChartLastTrade placement="candle" showAge renderMarker={(_, content, onChart) => <div data-on-chart={onChart}>{content}</div>} /></>} trade={null} legacy={false} /></LiveScreen>,
  )));
  const socket = await waitFor(() => live.sockets[0], "coin socket", 5_000);
  await act(async () => {
    socket.emit("hint", { type: "hello", provenance: provenance(41), set: true, coin_tape: true });
    assert.equal(socket.sets().at(-1)?.swap_coin, bell.coinType);
    socket.answerSet();
  });
  const rows = () => [...container.querySelectorAll('ol[aria-label="Recent trades"] li')];
  const pill = () => container.querySelector("[data-solid-activity]");
  const onChart = () => container.querySelector("[data-on-chart]")?.getAttribute("data-on-chart");
  const flashes = () => animations.all.filter((animation) => animation.target.parentElement === pill());
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const emit = async (data: unknown) => {
    await act(async () => {
      socket.emit("heartbeat");
      socket.emit("coin_tape", data);
    });
    await act(frame);
  };
  const snapshot = (checkpoint: number, swaps: ReturnType<typeof shared>[], from = 40) =>
    emit({ kind: "snapshot", coin: bell.coinType, checkpoint, from_checkpoint: from, part: 0, last: true, swaps });
  await snapshot(41, []);
  await act(async () => { await settleQueries(client); });
  await waitFor(() => rows().length === 1, "the older pinned trade survives an empty shared window", 2_000);
  assert.match(pill()?.textContent ?? "", /Buy 2\.50\sSUI/);
  assert.equal(onChart(), "true", "the trade was in the pool whose candles the chart draws");
  const startedReads = poolReads.length;

  const older = Array.from({ length: 17 }, (_, index) => ({
    ...shared(41, "1250000"), cursor: [41, 17 - index, 0, 0].join(":"),
  }));
  await snapshot(42, [shared(42, "2500000"), ...older]);
  assert.equal(rows().length, 19);
  assert.match(pill()?.textContent ?? "", /Sell 2\.50\sBROOK/);
  assert.equal(onChart(), "false", "a trade in the coin's other pool never points at this pool's candle");
  assert.equal(flashes().length, 0);
  const delayed = shared(43, "2750000", 1);
  await emit({ kind: "swap", swap: delayed });
  assert.equal(flashes().length, 0);

  const highlighted = () => animations.all.filter(animation => animation.target.tagName === "LI" && animation.keyframes[0]?.backgroundColor);
  assert.equal(highlighted().length, 0, "snapshots and delayed trades stay quiet");
  const fresh = shared(44, "3250000");
  await emit({ kind: "swap", swap: fresh });
  assert.match(pill()?.textContent ?? "", /Sell 3\.25\sBROOK/);
  assert.equal(rows().length, 21);
  assert.equal(highlighted().length, 1);
  assert.equal(highlighted()[0]?.target, rows()[0]);
  assert.match(String(highlighted()[0]?.keyframes[0]?.backgroundColor), /--down/);
  assert.equal(flashes().length, 1);
  await emit({ kind: "swap", swap: fresh });
  assert.equal(flashes().length, 1);
  assert.equal(poolReads.length, startedReads + 2, "one older page per pool when the stream fills, no read per swap");
  const historyStart = poolReads.length;
  history = { checkpoint: 46, rows: [gap, alternate, earlier] };
  const queryKey = poolTradesKey(primary);
  const cached = client.getQueryData<import("../coins/indexed-pool-live.ts").PoolTradesRead>(queryKey)!;
  assert.equal(cached.checkpoint, 39);
  const oldPoll = Promise.withResolvers<typeof cached>();
  const pending = client.fetchQuery({ queryKey, queryFn: () => oldPoll.promise, staleTime: 0 });
  const denseHead = { ...cached, checkpoint: 46, rows: busyPage.map((trade) => ({ ...cached.rows[0]!, checkpoint: 46, position: trade.cursor })) };
  await snapshot(46, [], 46);
  await act(async () => {
    oldPoll.resolve(denseHead);
    await pending;
    await settleQueries(client, 5_000);
  });
  await waitFor(() => [...container.querySelectorAll("button")].find(button => button.textContent === "Try again"),
    "an insufficient pinned response leaves the older-history retry available", 3_000);
  assert.ok(rows().length > 0, "confirmed trades remain on screen while the gap needs a retry");
  const activityTab = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === name)!;
  await act(async () => activityTab("Top traders").click());
  const ranking = container.querySelector('[data-activity-panel="top"]');
  assert.match(ranking?.textContent ?? "", /Traders unavailable/);
  const retryTraders = [...ranking!.querySelectorAll("button")].find(button => button.textContent === "Retry");
  assert.ok(retryTraders);
  refuseGapRead = false;
  await act(async () => { retryTraders.click(); await settleQueries(client); });
  await act(async () => activityTab("Trades").click());
  await waitFor(() => /Buy 4\.25\sSUI/.test(pill()?.textContent ?? ""), "the newest pinned gap fill reaches the pill quietly", 5_000);
  const recent = () => rows().map((row) => row.textContent).join(" ");
  assert.equal(highlighted().length, 1, "pinned gap recovery is quiet");
  assert.equal(rows().length, 22, "the gap fill and previously visible canonical fills stay visible");
  assert.match(recent(), /4\.25\sSUI/);
  assert.match(recent(), /2\.5\sBROOK/);
  assert.doesNotMatch(recent(), /9\.5\sSUI/, "an alternate cursor from previously covered history stays out");
  const pinnedReads = poolReads.slice(historyStart);
  assert.equal(behindGapReads, 2, "the reader answered successfully twice without reaching the gap");
  assert.equal(pinnedReads.filter((path) => path.endsWith("/" + primary.split(":")[1] + "/trades")).length, 4,
    "only the unresolved pool retries, including the manual retry");
  assert.equal(pinnedReads.filter((path) => path.endsWith("/" + secondary.split(":")[1] + "/trades")).length, 1);
  assert.equal(flashes().length, 1);

  const resumed = shared(47, "3500000");
  await emit({ kind: "swap", swap: resumed });
  await emit({ kind: "swap", swap: resumed });
  assert.match(pill()?.textContent ?? "", /Sell 3\.50\sBROOK/);
  assert.equal(flashes().length, 2, "the next genuine fill flashes once");
  assert.equal(highlighted().length, 2, "new trade feedback resumes after a gap");
  assert.equal(poolReads.length, historyStart + pinnedReads.length);

  const unfinished = { ...earlier, cursor: "47:1:2:0", quote_amount: "4400000000" };
  history = { checkpoint: 47, rows: [unfinished, markedAlternate, gap, alternate, earlier] };
  await emit({ kind: "unavailable", coin: bell.coinType });
  assert.equal(flashes().at(-1)?.playState, "idle", "losing the live source cancels the last flash");
  assert.match(recent(), /4\.25\sSUI/, "the recovered gap fill survives reconnect");
  assert.ok(!container.querySelector('[role="alert"]'), "transport loss alone offers no retry");
  await act(async () => {
    socket.emit("status", { state: "live", pool_key: primary, checkpoint: 47, cursor: unfinished.cursor, provenance: provenance(47) });
    socket.emit("status", { state: "live", pool_key: secondary, checkpoint: 47, cursor: markedAlternate.cursor, provenance: provenance(47) });
  });
  await waitFor(() => /Buy 4\.40\sSUI/.test(pill()?.textContent ?? ""), "the unreceived slot in the partial checkpoint reaches the pill quietly", 3_000);
  await act(async () => { await settleQueries(client); });
  assert.match(recent(), /3\.5\sBROOK/, "the received fill from that checkpoint stays visible");
  assert.match(recent(), /4\.4\sSUI/, "the distinct missed fill is recovered");
  assert.doesNotMatch(recent(), /9\.75\sSUI/, "the alternate in the partial checkpoint is excluded by its writer marker");
  assert.equal(flashes().length, 2);

  const pinned = { ...earlier, cursor: "48:1:0:0", timestamp_ms: Date.now(), quote_amount: "4500000000" };
  await act(async () => {
    socket.emit("market", {
      type: "trade", cursor: pinned.cursor, checkpoint: 48, timestamp_ms: pinned.timestamp_ms,
      provenance: { ...provenance(48), timestamp_ms: pinned.timestamp_ms }, summary: { coin: bell.coinType }, trade: pinned,
    });
  });
  assert.match(pill()?.textContent ?? "", /Buy 4\.50\sSUI/);
  assert.match(rows().map((row) => row.textContent).join(" "), /3\.5\sBROOK/);
  assert.equal(flashes().length, 3, "a genuinely new live pinned fill can flash during fallback");

  // The socket becomes live before each pool's first-page read returns.
  socket.emit("heartbeat");
  blockSecondary = true;
  const missed = { ...markedAlternate, cursor: "49:1:0:0", coin_swap_alternate: false, volume_usd: "50" };
  history = { checkpoint: 49, rows: [missed, pinned, unfinished, gap, earlier] };
  await act(async () => {
    socket.emit("status", { state: "unavailable", pool_key: secondary });
    socket.emit("status", { state: "live", pool_key: secondary, checkpoint: 49, cursor: "49:1:0:0", provenance: provenance(49) });
  });
  await waitFor(() => waitingForSecondary, "secondary recovery read started", 9_000);
  socket.emit("heartbeat");
  const ahead = { ...pinned, cursor: "50:1:0:0", timestamp_ms: Date.now() };
  await act(async () => socket.emit("market", {
    type: "trade", cursor: ahead.cursor, checkpoint: 50, timestamp_ms: ahead.timestamp_ms,
    provenance: { ...provenance(50), timestamp_ms: ahead.timestamp_ms }, summary: { coin: bell.coinType }, trade: ahead,
  }));
  assert.match(container.querySelector('[aria-label="Chart trades"]')?.textContent ?? "", /50:1:0:0/, "the live event reached the chart before the delayed read");
  delayedPool.resolve();
  await act(async () => { await settleQueries(client); });
  await act(async () => socket.emit("status", { state: "stale" }));
  await act(async () => socket.emit("status", { state: "fresh" }));
  const resumedFlashes = flashes().length;

  const matchMedia = window.matchMedia.bind(window);
  t.mock.method(window, "matchMedia", (query: string) => ({
    ...matchMedia(query), matches: query === "(pointer: coarse)" || matchMedia(query).matches,
  }));
  container.setAttribute("data-blast-ui", "");
  container.setAttribute("data-amounts", "hidden");
  const secondaryWindow = Array.from({ length: 20 }, (_, index) => ({
    ...shared(48, "4000000"), cursor: [48, 21 - index, 0, 0].join(":"),
  }));
  await snapshot(48, secondaryWindow, 48);
  assert.match(container.querySelector('[aria-label="Chart trades"]')?.textContent ?? "", /48:1:0:0/,
    "a full secondary-pool window leaves the primary pool's latest chart marker visible");
  assert.equal(flashes().length, resumedFlashes);
  await emit({ kind: "swap", swap: { ...shared(49, "4000000"), side: "buy", usd_value: "1200" } });
  assert.equal(pill()?.hasAttribute("data-large"), true, "a large buy is public, also while the viewer hides their balances");
  container.setAttribute("data-amounts", "shown");

  const sharedPrimary = {
    ...shared(51, pinned.quote_amount), venue: "cetus", pool_id: primary.split(":")[1],
    quote_type: SUI_COIN_TYPE, side: "buy",
  };
  await act(async () => socket.emit("status", { state: "unavailable", pool_key: primary }));
  await emit({ kind: "swap", swap: sharedPrimary });
  const primaryMarkers = () => container.querySelector('[aria-label="Chart trades"]')?.textContent?.split(",") ?? [];
  assert.equal(primaryMarkers().filter((cursor) => cursor.trim() === sharedPrimary.cursor).length, 1,
    "the chart marks a primary fill delivered by the shared tape while the pool subscription is unavailable");
  await snapshot(52, secondaryWindow.map((swap) => ({ ...swap, cursor: swap.cursor.replace(/^48:/, "52:") })), 51);
  assert.ok(primaryMarkers().includes(sharedPrimary.cursor), "the shared primary marker survives a full secondary window");

  history = {
    checkpoint: 52,
    rows: [
      { ...pinned, cursor: "52:22:0:0" },
      { ...pinned, cursor: sharedPrimary.cursor, timestamp_ms: sharedPrimary.timestamp_ms },
      pinned,
    ],
  };
  await act(async () => {
    await client.refetchQueries({ queryKey, exact: true });
    await settleQueries(client);
  });
  assert.ok(primaryMarkers().includes("52:22:0:0"), "the primary HTTP fallback adds the latest pool marker");
  assert.equal(primaryMarkers().filter((cursor) => cursor === sharedPrimary.cursor).length, 1,
    "the same primary fill from HTTP backfill does not add another marker");

  const select = (name: string) => act(async () => activityTab(name).click());
  await emit({ kind: "swap", swap: shared(53, "3250000") });
  const count = highlighted().length;
  await select("Top traders");
  await select("Trades");
  assert.equal(highlighted().length, count, "returning does not replay the last trade");
  await select("Top traders");
  await emit({ kind: "swap", swap: shared(54, "3500000") });
  await select("Trades");
  assert.equal(highlighted().length, count, "a hidden arrival stays quiet");
  await emit({ kind: "swap", swap: shared(55, "3750000") });
  assert.equal(highlighted().length, count + 1, "the next visible arrival lights once");
  window.reducedMotion = true;
  await emit({ kind: "swap", swap: shared(56, "4000000") });
  assert.equal(highlighted().length, count + 1, "reduced motion skips the tint");
});

test("an ecosystem coin shows Home's 24h volume and FDV on first load, before any stats frame, and no holder count Home does not know", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = poolCoin("MEOW");
  const volume = { usd: "316000.00", usd_complete: false };
  const home = {
    coins: [{
      ...fixtureMarket(0), lifecycle: "migrated", price_usd: "1.50", price_as_of_ms: Date.now(),
      presale_id: null, coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, holders: null, fdv_usd: "109030000.00",
      post_quantum: "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L",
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
  // No mark from the page's own read: Home's answer has to bring it.
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} postQuantum={undefined} chart={null} trade={null} legacy={false} />)));
  const overview = () => container.querySelector('[aria-label="Market overview"]')?.textContent ?? "";
  const labels = [...container.querySelectorAll('[aria-label="Market overview"] dt')].map(cell => cell.textContent);
  assert.deepEqual(labels, ["24h volume", "FDV", "DEX"], "no temporary second row for untracked pools");
  // Pending: the volume keeps its place with a skeleton, never a made-up zero.
  assert.doesNotMatch(overview(), /\$0/);
  await act(async () => { homeRead.resolve(); await settleQueries(client); });
  assert.deepEqual(asked, [coin.coinType]);
  assert.match(container.querySelector("a.coinPostQuantumLink")?.getAttribute("href") ?? "", /6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L$/, "the server's mark");
  assert.match(overview(), /FDV\$109\.03M/);
  // Home sends holders null for tracked coins: no figure, never 0.
  assert.doesNotMatch(overview(), /Holders/);
  assert.match(overview(), /24h volume\$316K24h volume: \$316K \(priced subtotal\)/);
  const key = coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey;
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

test("a listed coin's desktop header names its volume, liquidity and holders once, and no high from before we followed it", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  t.mock.method(globalThis, "fetch", async () => new Promise<Response>(() => {}));
  const volume = { usd: "443.00", usd_complete: true };
  const Chart = () => <p>{use(OwnTradeHistory) ? "Asks for own trades" : "Chart"}</p>;
  for (const [coin, legacy] of [[poolCoin("BELL"), false], [poolCoin("Visor"), true]] as const) {
    const client = createTestQueryClient();
    client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey, {
      coins: [{ ...fixtureMarket(0), lifecycle: "migrated", presale_id: null, coin_type: coin.coinType, holders: 3263, fdv_usd: "260000.00",
        recorded_high: { usd: "900000.00", at_ms: 1, all_stamped: true }, dex_volume: { ...volume, venues: { cetus: volume, bluefin: { usd: "0", usd_complete: true } } } }],
      missing: [], clock_ms: Date.now(), window: "24h", as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} chart={<Chart />} trade={null} legacy={legacy} />)));
    assert.doesNotMatch(container.textContent!, /Asks for own trades/, "the server keeps none for a coin nobody launched here");
    const labels = (where: string) => [...container.querySelectorAll(`${where} dt`)].map((cell) => cell.textContent);
    const header = labels("[data-header-facts]");
    assert.deepEqual(header, ["24h volume", "Liquidity", "Holders", "High", "Supply"]);
    assert.match(container.querySelector("[data-header-facts]")!.textContent!, /24h volume\$443.*Holders3,263/);
    assert.deepEqual(labels('[aria-label="Market overview"] [data-in-header]'), ["24h volume", "Holders"], "the row under the chart hides them on a desktop");
    await act(async () => root.unmount());
    client.clear();
  }
});

/** On 2026-12-24 the day's volume left a hole in the header of a coin whose reads had none, and "24h volume —" on the next coin. */
test("a listed coin with no volume and no holder count names both with a dash", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  t.mock.method(globalThis, "fetch", async () => new Promise<Response>(() => {}));
  for (const [coin, legacy] of [[poolCoin("BELL"), false], [poolCoin("Visor"), true]] as const) {
    const client = createTestQueryClient();
    const container = document.createElement("div");
    const root = createRoot(container);
    const header = () => container.querySelector("[data-header-facts]")?.textContent;
    await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} chart={<p>Chart</p>} trade={null} legacy={legacy} />)));
    assert.equal(header(), "24h volume00.0KLiquidity00.0KHolders00.0KHigh00.0KSupply000.0M", "both wait for the read");
    await act(async () => client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey, {
      coins: [{ ...fixtureMarket(0), lifecycle: "migrated", presale_id: null, coin_type: coin.coinType, holders: null, fdv_usd: "260000.00" }],
      missing: [], clock_ms: Date.now(), window: "24h", as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
    }));
    await waitFor(() => header()?.startsWith("24h volume\u2014No figureLiquidity\u2014No figureHolders\u2014No figure"), "both named with a dash");
    await act(async () => root.unmount());
    client.clear();
  }
});

test("a listed coin's header has only the newest answer's volume, for a day, and the block keeps the last count with its time", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  t.mock.method(globalThis, "fetch", async () => new Promise<Response>(() => {}));
  const coin = poolCoin("BELL");
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const volume = { usd: "443.00", usd_complete: true };
  const now = Date.now();
  const answer = (checkpoint: number, day: object = {}) => client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey, {
    coins: [{ ...fixtureMarket(0), lifecycle: "migrated", presale_id: null, coin_type: coin.coinType, holders: null, fdv_usd: "260000.00", ...day }],
    missing: [], clock_ms: now, window: "24h", as_of: { checkpoint, timestamp_ms: now, lag_ms: 0 }, pool_volumes: {},
  });
  const day = {
    dex_volume: { ...volume, venues: { cetus: volume, bluefin: { usd: "0", usd_complete: true } } },
    dex_swaps: { scope: "cetus_bluefin", count: 6, sides: { buys: 1, sells: 5 }, market_checkpoint: 1, to_ms: now },
  };
  answer(1, day);
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} chart={<p>Chart</p>} trade={null} legacy={false} />)));
  const shown = () => container.querySelector('[data-header-facts] [data-market-fact="24h volume"] dd')?.textContent;
  const block = () => container.querySelector("[data-coin-flow]")?.textContent ?? "";
  assert.match(shown() ?? "", /^\$443/);
  const counted = block();
  assert.match(counted, /as of \d\d:\d\d/);
  await act(async () => { answer(2); });
  await waitFor(() => shown() === "\u2014No figure", "an answer without that day says nothing of today");
  assert.equal(block(), counted, "the block says when its count is from");
  await act(async () => { answer(3, day); });
  await waitFor(() => shown()?.startsWith("$443"), "the next answer with it");
  t.mock.method(Date, "now", () => now + 86_460_001);
  await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
  assert.equal(shown(), "\u2014No figure");
});

test("a graduated coin's desktop header keeps the holder count's place while it is read", async (t) => {
  const { document, window } = installTestDom();
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); window.localStorage.clear(); });
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...poolCoin("Visor")} chart={<p>Chart</p>} trade={null} />)));
  assert.deepEqual([...container.querySelectorAll("[data-header-facts] dt")].map((cell) => cell.textContent), ["24h volume", "Liquidity", "Holders", "High", "Supply"]);
});

test("coins with counted holders have a list and a map, and the others no Holders tab", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return Response.json({}, { status: 404 });
  });
  const screens = [
    ["counted", <LegacyCoinScreen key="counted" {...poolCoin("BELL")} chart={null} trade={null} legacy={false} />],
    ["V1", <LegacyCoinScreen key="v1" {...poolCoin("Visor")} chart={null} trade={null} />],
    ["uncounted", <LegacyCoinScreen key="uncounted" {...poolCoin("BROOK")} chart={null} trade={null} legacy={false} />],
  ] as const;
  const seen = [];
  for (const [kind, screen] of screens) {
    asked.length = 0;
    const client = createTestQueryClient();
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(withQueryClient(client, screen)));
    assert.equal(container.querySelector('[data-page-return="header"]'), null);
    seen.push([kind, /Graduated/.test(container.textContent ?? "")]);
    const holders = container.querySelector<HTMLButtonElement>('[role="tab"][id$="-holders"]');
    if (kind === "uncounted") {
      assert.equal(holders, null, "an uncounted coin never says it has no holders");
      assert.equal(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent, "Trades");
      assert.deepEqual(asked.filter((url) => url.includes("/vesting")), [], "vestings wait for their own tab");
    } else {
      await act(async () => holders!.click());
      assert.equal(container.querySelector('[aria-label="Holders view"]')?.textContent, "ListMap");
    }
    await act(async () => root.unmount());
    client.clear();
  }
  assert.deepEqual(seen, [
    ["counted", false],
    ["V1", true],
    ["uncounted", false],
  ]);
});

const holdersAnswer = (coin: Readonly<{ coinType: string; decimals: number }>, holders: readonly unknown[]) =>
  Response.json({ coin_type: coin.coinType, presale_id: null, decimals: coin.decimals, price_usd: null, price_as_of_ms: null, holders, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 } });

// Fails if a coin that is not in our list, so nobody counts its holders for us, waits for a count that never comes.
test("a coin outside our list with no holders says that none were reported", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { CoinHoldersTape } = await import("./CoinHoldersTape.tsx");
  const coin = { coinType: `0x${"5a".repeat(32)}::bell::BELL`, decimals: 6 };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => String(input).startsWith(SOCIAL_HOME_HOLDERS_PATH)
    ? holdersAnswer(coin, []) : Response.json({}, { status: 404 }));
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(withQueryClient(client, <CoinHoldersTape coinType={coin.coinType} source={{ symbol: "BELL" }} />)));
  await act(async () => settleQueries(client));
  assert.match(container.textContent ?? "", /No holders reported/);
  assert.doesNotMatch(container.textContent ?? "", /Still counting/);
});

// Fails if a coin whose holders are being counted says that nobody holds it, in the list or on the map, or if the
// page needs a reload to show the finished count.
test("a coin whose holders are being counted says so, until the count is in", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const coin = poolCoin("BELL");
  const holder = { actor: { type: "address", address: `0x${"ab".repeat(32)}`, short: "0xabab…abab" }, balance: "5000000", share_bps: 500, value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, why: null };
  let holders: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => String(input).startsWith(SOCIAL_HOME_HOLDERS_PATH)
    ? holdersAnswer(coin, holders) : Response.json({}, { status: 404 }));
  // It took this process for a server, where a query sets no timer.
  const { environmentManager, timeoutManager } = await import("@tanstack/react-query");
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  t.after(() => environmentManager.setIsServer(() => wasServer));
  const polls = new Map<number, () => void>();
  let polled = 0;
  t.mock.method(timeoutManager, "setInterval", (poll: () => void) => { polls.set(++polled, poll); return polled; });
  t.mock.method(timeoutManager, "clearInterval", (which: number) => { polls.delete(which); });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const press = async (button: HTMLButtonElement | undefined | null) => {
    await act(async () => button!.click());
    await act(async () => settleQueries(client));
  };
  const view = (name: string) => press([...container.querySelectorAll<HTMLButtonElement>('[aria-label="Holders view"] button')].find((button) => button.textContent === name));
  const text = (part: string) => container.querySelector(part)?.textContent ?? "";
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} />)));
  await press(container.querySelector<HTMLButtonElement>('[role="tab"][id$="-holders"]'));
  assert.match(text("[data-holders-list]"), /Still counting this coin’s holders/);
  await view("Map");
  assert.equal(text("[data-holders-map]"), "Still counting this coin’s holders", "also when the wallet links could not be read");
  await view("List");
  holders = [holder];
  await act(async () => { for (const poll of [...polls.values()]) poll(); await settleQueries(client); });
  assert.doesNotMatch(text("[data-holders-list]"), /Still counting/);
  assert.match(text("[data-holders-list]"), /0xabab/);
  await view("Map");
  assert.match(text("[data-holders-map]"), /Connected wallets couldn’t load/, "with the count in, the failure is the reason");
});

for (const symbol of ["BROOK", "BELL"]) {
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

    const coin = poolCoin(symbol);
    await act(async () => root.render(withQueryClient(client,
      <LiveScreen enabled><LegacyCoinScreen {...coin} chart={null} trade={null} legacy={false} /></LiveScreen>,
    )));
    const overview = () => container.querySelector('[aria-label="Market overview"]')?.textContent ?? "";
    const socket = await waitFor(() => live.sockets[0], "coin socket", 5_000);
    const provenance = { network: "mainnet", deployment_fingerprint: null, checkpoint: 50, timestamp_ms: 100, observed_ms: 100, lag_ms: 0 };
    await act(async () => {
      socket.emit("hint", { type: "hello", set: true, provenance });
      if (!socket.query.getAll("pool").includes(coin.poolKey)) {
        assert.ok(socket.sets().at(-1)?.pools.includes(coin.poolKey));
        socket.answerSet();
      }
    });
    await act(async () => socket.emit("status", { state: "live", pool_key: coin.poolKey, checkpoint: 50, cursor: "50:0:0:0", provenance }));
    const send = (frameCoin: string) => act(async () =>
      socket.emit("stats", {
        type: "coin_stats", coin: frameCoin, pool_key: coin.poolKey, checkpoint: 50,
        timestamp_ms: 100, cursor: "50:0:0:0", provenance,
        holders: 38, market: { fdv_usd: "11000.00" }, volume_24h: { usd: "22000" },
      }),
    );
    await send(poolCoin("OLDIE").coinType);
    assert.doesNotMatch(overview(), /Holders38|\$11K|\$22K/);
    assert.match(overview(), /24h volume00\.0K.*FDV00\.0K/);
    await send(coin.coinType);
    assert.match(overview(), /24h volume\$22K.*Holders38.*FDV\$11K/);
  });
}

test("a graduated DEX coin's header shows Home's 24h move, its launch date and copyable type, and no internal version badge", async (t) => {
  const dom = installTestDom();
  installNoopCanvas(dom);
  const { document, window } = dom;
  const { act, useContext } = await import("react");
  const { CoinPageRanges } = await import("#web/components/blast-ui/blocks/coin/coin-returns.ts");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const { PoolChart } = await import("../coins/PoolChart.tsx");
  const coin = poolCoin("OLDIE");
  const now = Date.now();
  // Not the placeholder's sample date, so the rendered date proves it came from the read.
  const launchedMs = Date.UTC(2024, 2, 4, 12);
  const provenance = { source: "blast-infra", network: null, deployment: null, checkpoint: 1, timestampMs: now, observedAt: now, lagMs: 0 } as const;
  const home = {
    coins: [{
      ...fixtureMarket(0), lifecycle: "migrated", price_usd: "2", price_as_of_ms: now, change_24h_bps: 720, launched_ms: launchedMs,
      presale_id: null, coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, holders: 3234, fdv_usd: "2000.00",
    }],
    missing: [], clock_ms: now, window: "24h" as const, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 }, pool_volumes: { [coin.coinType]: null },
  };
  const homeRead = Promise.withResolvers<void>();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname.endsWith("/candles")) return Response.json({
      provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1, timestamp_ms: now, observed_ms: now, lag_ms: 0 },
      interval: url.searchParams.get("interval"), migration: null,
      candles: [{
        bucket_start: candleBucketStart(url.searchParams.get("interval") as CandleInterval, now), interval: url.searchParams.get("interval"), open: "1", high: "1", low: "1", close: "1",
        volume_quote: "1000000000", volume_meme: "1000000000", volume_usd: "0.5", buys: 1, sells: 0, trades: 1,
      }],
    });
    if (url.pathname === "/api/social/home/coins") {
      await homeRead.promise;
      return Response.json(home);
    }
    if (url.pathname === "/api/social/prices" && url.searchParams.has("opens")) return Response.json({
      window: "24h", clock_ms: now, as_of: home.as_of,
      prices: [{
        presale_id: null, coin_type: coin.coinType, tier: "5m", from_ms: 0, points: [], price_usd: "2", price_as_of_ms: now,
        price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
        opens: { "1h": "2", "6h": "1.6", "24h": "1.9", "7d": "1", "30d": "4" },
      }],
    });
    if (url.pathname !== "/api/launchpad/discovery") return Response.json({}, { status: 404 });
    return Response.json({
      view: "graduated",
      section: { state: "available", data: { rows: [], nextCursor: null }, provenance },
      legacyMarket: { [coin.coinType]: { totalSupplyAtoms: "1000000000000", circulatingSupplyAtoms: "750000000000", description: "Believe." } },
    });
  });
  const client = createTestQueryClient();
  client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: SUI_COIN_TYPE, window: "1h" }).queryKey, () => ({
    presale_id: null, coin_type: SUI_COIN_TYPE, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: now, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  function Returns() {
    return <i data-day-return={useContext(CoinPageRanges)?.["24h"]} />;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    homeRead.resolve();
    await act(async () => root.unmount());
    window.localStorage.removeItem("blast.coin-chart.unit");
    client.clear();
  });
  await act(async () => root.render(withQueryClient(client, <LegacyCoinScreen {...coin} trade={null} chart={
    <><PoolChart poolKey={coin.poolKey} symbol={coin.symbol} decimals={coin.decimals} initialControls={DEFAULT_CHART_CONTROLS} /><Returns /></>
  } />)));
  // While Home's read is on its way, the age's place is held, so the chips after it stay put.
  const age = () => container.querySelector('[data-chip="age"]');
  const held = () => /^00d/.test(age()?.textContent ?? "");
  assert.ok(held(), "the age's place is held");
  // The description has its own read: it shows while Home's read is still on its way.
  await waitFor(() => container.textContent?.includes("Believe.") === true, "the description, not held behind Home's read");
  await act(async () => { homeRead.resolve(); await settleQueries(client); });
  await waitFor(() => !held(), "the held place gives way to the age");
  await waitFor(() => container.querySelector('[class*="marketPrice"] strong')?.textContent === "$1.5K", "the circulating market cap");
  // The move beside the market cap, as a bonding coin's header has it.
  const change = () => container.querySelector<HTMLElement>('[class*="priceChange"]:not([data-held])');
  await waitFor(() => change()?.textContent?.includes("24h"), "the 24h move");
  assert.equal(change()?.getAttribute("data-direction"), "up");
  assert.equal(change()?.querySelector("[data-short-period]"), null, "beside a dollar price a day needs no more words");
  const daily = container.querySelector('[data-return-window="24h"]');
  assert.equal(daily?.textContent, "1D" + change()?.textContent?.split(" ")[0]);
  assert.deepEqual([...container.querySelectorAll("[data-return-window]")].map((tile) => tile.textContent),
    [daily?.textContent, "1W+100%", "1M−50%", "3M—", "1Y—", "All+300%"], "a listed coin has every period too");
  // What the data has: the age and the type. The creator is not in any read: nothing drawn for it.
  // A pool coin's age counts from its package's publish time: when the coin was created.
  assert.equal(age()?.querySelector("time")?.dateTime, "2024-03-04T12:00:00.000Z");
  assert.doesNotMatch(container.textContent ?? "", /Created by/);
  assert.ok(container.querySelector('button[aria-label^="Coin "][aria-label$="Copy full coin address"]'));
  assert.equal(container.querySelector('a[aria-label="Open coin on Suiscan"]'), null);
  // "V1" is how Blast built the coin, not something a trader decides on.
  assert.doesNotMatch(container.textContent ?? "", /\bV1\b/);
  // The feed has no daily volume, pool depth, 3M or 1Y open. Nobody counted its trades: that block has no place until a coin page's did (`useCoinFlow`).
  assert.deepEqual(container.textContent?.match(/(?:24h volume|Liquidity|3M|1Y|[15]m|[16]h|24h|Buys |Sells |.)—/g), ["24h volume—", "Liquidity—", "3M—", "1Y—", "5m—", "Buys —", "Sells —"]);
  // Reviewed at blast-infra 418fd16: a header said +50% over a block of buys and sells that said −25%. The block says the page's.
  assert.deepEqual([...container.querySelectorAll('[data-coin-flow] [aria-label="Window"] button')].map((tab) => tab.textContent), ["5m—", "1h0.00%", "6h+25.00%", `24h${change()?.textContent?.split(" ")[0]}`]);
  // An older coin we started to record today: the move stays, without a day it does not cover.
  const { queryKey } = coinsByIdsQuery([coin.coinType], "24h", undefined, "row");
  await act(async () => { client.setQueryData(queryKey, (read) => read && { ...read, coins: read.coins.map((row) => ({ ...row, change_24h_from_ms: now - 3 * 3_600_000 })) }); });
  await waitFor(() => /% 3h price$/.test(change()?.textContent ?? ""), "the three hours the move covers");
  assert.equal(daily?.textContent, "1D+5.26%", "1D compares with a whole day ago, never with three hours");
  assert.ok(change()?.querySelector(":scope > [data-short-period]"), "no tile names three hours, so the narrowest phone keeps them");
  // The price in SUI: the move is still the dollar price's, and says so.
  const currency = container.querySelector<HTMLSelectElement>('select[aria-label="Price currency"]')!;
  await act(async () => {
    currency.value = "quote";
    currency.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.match(container.querySelector("[data-cap-price] strong")?.textContent ?? "", /SUI$/);
  assert.match(change()?.textContent ?? "", /% 3h price USD$/);
  assert.equal(change()?.dataset.namesDollars, "true", "a phone has no room for it beside the ticker");
  assert.ok(container.querySelector("[data-day-return]"), "the coin's own tab among the recent coins keeps the move");
  // Reviewed at 22b0ad39f: on a first visit the day's dollars waited, unseen, for the next page.
  assert.equal(container.querySelector("[data-under-chart]"), null);
  const priced = (usd: string) => [{ quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1", usd, usd_complete: true }];
  await act(async () => { client.setQueryData(queryKey, (read) => read && { ...read, coins: read.coins.map((row) => ({ ...row, activity: { ...row.activity, scope: "pool" as const, window: "24h" as const, to_ms: Date.now(), buyers: 3, sellers: 1, bought: priced("30.00"), sold: priced("10.00") } })) }); });
  await waitFor(() => /Buyers 3\$30Net \+\$20Sellers 1\$10$/.test(container.querySelector("[data-under-chart] [data-coin-flow]")?.textContent ?? ""), "Home's day under the chart, at once");
});

test("a coin priced in USDC has the follow icon", async () => {
  const { document } = installTestDom();
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const vault = poolCoin("vaultBTC");
  const client = createTestQueryClient();
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(withQueryClient(client, <LegacyCoinScreen {...vault} legacy={false} chart={null} trade={null} />));
  assert.equal(page.querySelectorAll('button[aria-label="Follow $vaultBTC"]').length, 1);
});

test("a pool coin's page wears the check our coin list gives it", async (t) => {
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(withSitePictures(LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, verified_team: true } : row))));
  const { document } = installTestDom();
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const { UntrackedCoinScreen } = await import("../coins/UntrackedCoinScreen.tsx");
  const checks = (screen: ReactElement) => {
    const page = document.createElement("div");
    page.innerHTML = renderToStaticMarkup(withQueryClient(createTestQueryClient(), screen));
    return [...page.querySelectorAll('h1 [role="img"]')].map((mark) => mark.getAttribute("aria-label"));
  };
  assert.deepEqual(checks(<LegacyCoinScreen {...poolCoin("LEAF")} legacy={false} chart={null} trade={null} />), ["Verified"]);
  assert.deepEqual(checks(<LegacyCoinScreen {...poolCoin("CENT")} legacy={false} chart={null} trade={null} />), []);
  assert.deepEqual(checks(<LegacyCoinScreen {...poolCoin("BELL")} legacy={false} chart={null} trade={null} />), ["Verified community"]);
  // The same coin before it has a pool.
  assert.deepEqual(checks(<UntrackedCoinScreen coinType={listedType("LEAF")} name="Leaf" symbol="LEAF" trading={false} />), ["Verified"]);
});

test("a pool coin's chart keeps its room on the page while its section streams in", async () => {
  installTestDom();
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CompactChartLoading } = await import("../../launchpad/chart/CoinChart.tsx");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  // A section that cannot render on the server leaves what a slow one shows: its stand-in.
  const Late = (): never => { throw new Error("not here yet"); };
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(withQueryClient(createTestQueryClient(), <LegacyCoinScreen {...poolCoin("LEAF")} legacy={false} trade={null}
    chart={<Late />} chartLoading={<CompactChartLoading external controls={DEFAULT_CHART_CONTROLS} />} />));
  const chart = page.querySelector('[aria-label="Price chart"]');
  assert.ok(chart?.querySelector("[data-chart-skeleton]"));
  assert.doesNotMatch(chart?.textContent ?? "", /Loading chart/);
});
