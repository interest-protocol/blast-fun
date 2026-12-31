import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { HomeCoinMarket } from "@blast/core/modules/social/contracts/coin-market.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { HomeAmount } from "@blast/core/modules/social/contracts/home.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { installLiveSocket, LIVE_TICKET_PATH, liveTicket } from "../../../test/fixtures/lib/live-socket.testing.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import type { MarketExtras } from "./SalePriceChart.tsx";
import { rangeMove, rangeMoves } from "../../../test/fixtures/social/range-tiles.ts";

const { document, window: testWindow } = installTestDom();
const { act } = await import("react");
const { focusManager } = await import("@tanstack/react-query");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { SaleMarket, SaleMarketView } = await import("./SaleMarket.tsx");
const { SaleView } = await import("./SaleView.tsx");
const { ChartTradeContext } = await import("#web/components/launchpad/chart/chart-trade-context.ts");
const { coinsByIdsQuery } = await import("../social/coin-home/home-client.ts");
const { marketVolume } = await import("../social/coin-home/home-model.ts");
const { createTestQueryClient, withQueryClient } = await import(
  "#web/lib/query/test-client.ts"
);
const { fixtureCoinMarket, fixtureMarket } = await import(
  "../../../test/fixtures/presale-pages/market-fixtures.ts"
);
const { coinOpensQuery } = await import("../social/prices/use-coin-returns.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { FIXTURE_NOW, fixtureDetail, fixtureViewerEntry } = await import(
  "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts"
);

const view = (coin = fixtureMarket(), overrides = {}) => (
  <SaleMarketView
    coin={coin}
    liquidity={{
      amount: "300000000000000000",
      bps: 3000,
      decimals: 9,
      symbol: coin.symbol,
    }}
    asOf={{ checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 }}
    volume={[
      {
        quote_type: coin.quote.type,
        quote_symbol: coin.quote.symbol,
        quote_decimals: coin.quote.decimals,
        atoms: "4200000000",
        usd: null,
        usd_complete: false,
      },
    ]}
    nowMs={FIXTURE_NOW}
    loading={false}
    failed={false}
    onRetry={() => {}}
    {...overrides}
  />
);

test("tablet presales retain volume and holders below the compact header", async (t) => {
  const match = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({
    ...match(query), matches: query === "(max-width: 1024px)",
  }));
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(view(fixtureMarket(), {
    header: { coin: { key: "coin", iconUrl: null, symbol: "COIN" }, identity: null, meta: { addresses: null, chips: null } },
    chart: (_: MarketExtras, content: { overview: React.ReactNode }) => content.overview,
  })));
  assert.match(container.textContent!, /24h volume/);
  assert.match(container.textContent!, /Holders/);
});

test("liquidity uses backend allocation independently of wallet balances and market availability", () => {
  const html = renderToStaticMarkup(
    view(fixtureMarket(), { coin: null, failed: true }),
  );
  assert.match(html, /Pool allocation at launch/);
  assert.match(html, /30% of supply/);
  assert.match(html, /300000000 KSTL/);
  const missing = renderToStaticMarkup(view(fixtureMarket(), { liquidity: null }));
  assert.doesNotMatch(missing, /Pool allocation at launch|Unavailable/, "an unread allocation is left out with its label");
  assert.doesNotMatch(missing, /30% of supply/);
});

test("top 100 are paginated by ten, retain ranks, and clamp when a refresh reduces the list", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(view()));
  const next = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Pages of holders"] [aria-label="Next page"]',
    )!;
  const previous = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Pages of holders"] [aria-label="Previous page"]',
    )!;
  assert.equal(container.querySelectorAll("table tr").length, 11);
  assert.match(container.textContent!, /1–10 of 100 top holders/);
  const current = () => container.querySelector('[aria-label="Pages of holders"] [aria-current="page"]')?.textContent;
  assert.equal(current(), "1");
  assert.equal(previous().disabled, true);
  assert.match(container.innerHTML, /href="\/@holder1"/);
  await act(async () => next().click());
  assert.match(container.textContent!, /11–20 of 100/);
  assert.ok(!container.querySelector('a[href="/@holder1"]'));
  for (let index = 0; index < 8; index++) await act(async () => next().click());
  assert.match(container.textContent!, /91–100 of 100/);
  assert.equal(next().disabled, true);
  await act(async () => previous().click());
  assert.match(container.textContent!, /81–90 of 100/);
  await act(async () => root.render(view(fixtureMarket(13))));
  assert.match(container.textContent!, /11–13 of 13 top holders/);
  assert.equal(current(), "2");
  await act(async () => root.render(view(fixtureMarket(100))));
  assert.match(container.textContent!, /11–20 of 100 top holders/);
  assert.equal(current(), "2");
});

test("missing, loading, genuine zero, tiny ownership, and failed refresh remain distinct", () => {
  const coin = fixtureMarket(1);
  const loading = renderToStaticMarkup(
    view(coin, { coin: null, loading: true }),
  );
  assert.match(loading, /Loading holders/);
  assert.doesNotMatch(loading, /No holder wallets|>0</);
  const missing = renderToStaticMarkup(
    view(coin, { coin: null, failed: true }),
  );
  assert.match(missing, /Holder data is unavailable|Retry market data/);
  const hidden = renderToStaticMarkup(view(coin, { volume: null }));
  assert.doesNotMatch(hidden, /Volume 24h|Unavailable/, "an unread volume is left out with its label");
  const delayed = renderToStaticMarkup(
    view(coin, {
      asOf: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 61_000 },
    }),
  );
  assert.match(delayed, /Updates delayed/);
  const old = renderToStaticMarkup(
    view(coin, {
      asOf: { checkpoint: 1, timestamp_ms: FIXTURE_NOW - 61_000, lag_ms: 0 },
    }),
  );
  assert.match(old, /Updates delayed/);
  const zero = renderToStaticMarkup(view({ ...fixtureMarket(0), holders: 0 }));
  assert.match(zero, /No holder wallets yet/);
  const tiny = renderToStaticMarkup(
    view(
      {
        ...coin,
        top_holders: {
          holders: [
            { ...coin.top_holders.holders[0]!, balance: "1", share_bps: 0 },
          ],
          share_bps: 0,
        },
      },
      { failed: true },
    ),
  );
  assert.match(tiny, /&lt;0\.01%/);
  assert.match(tiny, /0\.000000001 KSTL/);
  assert.match(tiny, /Updates delayed/);
  assert.match(tiny, /Retry market data/);
});

test("only a migrated sale mounts market data, with a separate query key from Home's ten holders", () => {
  const client = createTestQueryClient();
  const coin = fixtureMarket();
  const query = coinsByIdsQuery([coin.presale_id!], "24h", 100, "row");
  assert.notDeepEqual(
    query.queryKey,
    coinsByIdsQuery([coin.presale_id!], "24h").queryKey,
  );
  client.setQueryData(query.queryKey, {
    coins: [coin],
    missing: [],
    clock_ms: FIXTURE_NOW,
    window: "24h",
    as_of: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 },
    pool_volumes: { [coin.coin_type]: [] },
  });
  const html = renderToStaticMarkup(
    withQueryClient(
      client,
      <SaleView
        detail={fixtureDetail("kstl")}
        nowMs={FIXTURE_NOW}
        viewerEntry={fixtureViewerEntry("kstl")}
        tradingClaims={<ButtonBase>Claim my allocation</ButtonBase>}
      />,
    ),
  );
  assert.ok(html.includes("data-coin-chart-header"));
  assert.ok(html.indexOf("data-coin-chart-header") < html.indexOf("24h volume"));
  assert.ok(html.indexOf("24h volume") < html.indexOf('aria-label="Trading activity"'));
  assert.ok(html.indexOf('aria-label="Trading activity"') < html.indexOf("Claim my allocation"));
  const page = document.createElement("div");
  page.innerHTML = html;
  const tabs = page.querySelectorAll('section[aria-label="Trading activity"] [role="tab"]');
  assert.deepEqual([...tabs].map(tab => tab.getAttribute("aria-label")), ["Trades", "Top traders", "Holders, 102", "Theses", "Vestings", "Dev", "You"]);
  assert.equal(tabs[0]?.getAttribute("aria-selected"), "true");
  assert.doesNotMatch(html, /presaleHistory|Pool allocation at launch/);
  // The Holders tab holds the top holders with the pool's allocation at launch.
  const holders = renderToStaticMarkup(view(coin, { activity: (content: React.ReactNode) => <section aria-label="Activity">{content}</section> }));
  assert.doesNotMatch(holders, /Top holders/);
  assert.match(holders, /30% of supply/);
  assert.match(holders, /300000000 KSTL/);
  // The allocation comes from the sale's own terms.
  const different = fixtureDetail("kstl");
  const allocation = renderToStaticMarkup(withQueryClient(client, <SaleMarket
    nowMs={FIXTURE_NOW}
    sale={different.presale}
    terms={{ ...different.terms!, supply: { ...different.terms!.supply, liquidity: { bps: 2500, amount: "250000000000000000" } } }}
  />));
  assert.match(allocation, /25% of supply/);
  assert.match(allocation, /250000000 KSTL/);
  const active = renderToStaticMarkup(
    withQueryClient(
      client,
      <SaleView
        detail={fixtureDetail("mrdn")}
        nowMs={FIXTURE_NOW}
        viewerEntry={null}
      />,
    ),
  );
  assert.doesNotMatch(active, /Volume 24h|Top holders|>Activity<\/h2>/);
  client.clear();
});

test("Coin board: FDV is between the chart and trades, and the price card gets the day's move", () => {
  let extras: MarketExtras | null = null;
  const chart = (value: MarketExtras) => { extras = value; return <section>Chart fixture</section>; };
  const html = renderToStaticMarkup(view(fixtureMarket(), { market: fixtureCoinMarket(), chart, activity: () => <section>Recent trades fixture</section> }));
  assert.match(html, /Chart fixture.*<dt>FDV<\/dt>.*Recent trades fixture/);
  // Without a pool read the liquidity tile is left out: FDV, Volume 24h, Holders.
  assert.deepEqual([...html.matchAll(/<dt>([^<]+)<\/dt><dd>/g)].map((match) => match[1]), ["FDV", "Holders", "Volume 24h"]);
  assert.match(html, /<dt>FDV<\/dt><dd>.*\$412\.7M/);
  assert.match(html, /Copy full FDV in USD: \$412700000\.00/);
  assert.deepEqual(extras!.move, { bps: 342 });
  // A read without a FDV or a dollar move leaves both out; a pending read holds the tile's place.
  const bare = fixtureCoinMarket({ fdv_usd: null });
  const none = renderToStaticMarkup(view(fixtureMarket(), { market: { ...bare, windows: { ...bare.windows, "24h": { ...bare.windows["24h"], change_usd: null } } }, chart }));
  assert.doesNotMatch(none, /FDV/);
  assert.equal(extras!.move, null);
  assert.match(renderToStaticMarkup(view(fixtureMarket(), { market: null, marketLoading: true, chart })), /<dt>FDV<\/dt><dd><span aria-hidden="true" class="text">0000<\/span>/);
  assert.doesNotMatch(renderToStaticMarkup(view(fixtureMarket(), { market: null, chart })), /FDV/, "a failed read is left out with its label");
});

test("Coin board: Volume 24h shows a compact total without a breakdown", () => {
  const coin = fixtureMarket();
  const amount = (usd: string | null, usd_complete: boolean): HomeAmount => ({ quote_type: coin.quote.type, quote_symbol: coin.quote.symbol, quote_decimals: coin.quote.decimals, atoms: "31700000000000", usd, usd_complete });
  const tile = (volume: HomeAmount[]) => {
    const html = renderToStaticMarkup(view(coin, { volume }));
    return html.match(/<dt>Volume 24h<\/dt><dd>([\s\S]*?)<\/dd>/)?.[1] ?? "";
  };
  const priced = tile([amount("31700000.00", true)]);
  assert.equal(priced, "$31.7M");
  const unnamed = { ...amount(null, false), quote_type: "0x9::other::OTHER", quote_symbol: null };
  const partial = tile([amount("1200.00", true), unnamed]);
  assert.equal(partial, '<span title="24h volume: $1.2K (priced subtotal)"><span aria-hidden="true">$1.2K</span><span class="sr-only">24h volume: $1.2K (priced subtotal)</span></span>', "the priced part, without a suffix, saying it is a subtotal");
  const unpriced = tile([amount(null, false)]);
  assert.match(unpriced, /<i class="[^"]*sale-volume-amount[^"]*">/, "no dollar figure: the coins, at the figure's size");
  assert.match(unpriced, />31\.7M USDC</, "compact like the neighbouring figures, never a wrapped long amount");
  assert.doesNotMatch(unpriced, /data-copy-value/);
  assert.doesNotMatch(renderToStaticMarkup(view(coin, { volume: [unnamed] })), /Volume 24h|an unlisted coin/);
  assert.doesNotMatch(renderToStaticMarkup(view(coin, { volume: [{ ...amount("0", false), usd: null, atoms: "0" }] })), /Volume 24h/, "the server's zero row is no proof of a day without trades");
  // A read with the day's sum (curve trades plus DEX swaps) shows Home's figure for the same coin, not the pool's own volume.
  const summed = { ...coin, dex_volume: { usd: "52340.5", usd_complete: false, venues: {
    cetus: { usd: "52340.5", usd_complete: true }, bluefin: { usd: null, usd_complete: false },
  } } };
  const home = marketVolume(summed).text!;
  assert.equal(home, "$52.3K");
  assert.match(renderToStaticMarkup(view(summed, { volume: [amount("31700000.00", true)] })).match(/<dt>Volume 24h<\/dt><dd>([\s\S]*?)<\/dd>/)?.[1] ?? "",
    /<span aria-hidden="true">\$52\.3K<\/span><span class="sr-only">24h volume: \$52\.3K \(priced subtotal\)<\/span>/, "Home's figure, saying it is a subtotal");
  const priceNamed = tile([amount(null, false), unnamed]);
  assert.equal((priceNamed.match(/<i class="[^"]*sale-volume-amount/g) ?? []).length, 1, "only the named coin's amount is drawn");
});

test("Coin board: Liquidity shows compact balances and copies exact values", async (t) => {
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "12500000000000000000000000", quote_atoms: "1", as_of_ms: Date.UTC(2026, 9, 27, 14) };
  const marketView = view(fixtureMarket(), { market: fixtureCoinMarket({ pool, decimals: 18, quote: { ...fixtureMarket().quote, decimals: 18 }, liquidity_usd: "9420000.00" }) });
  const html = renderToStaticMarkup(marketView);
  assert.deepEqual([...html.matchAll(/<dt>([^<]+)<\/dt><dd>/g)].map((match) => match[1]), ["FDV", "Holders", "Volume 24h", "DEX", "Liquidity"]);
  assert.match(html, /<dt>Liquidity<\/dt><dd>.*\$9\.42M/);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (value: string) => { copied.push(value); } },
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  await act(async () => root.render(marketView));
  // One press copies the exact values: no box opens first.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Copy liquidity: $9.42M"]')!.click());
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.deepEqual(copied, ["$9420000.00\n12500000 KSTL\n0.000000000000000001 USDC"]);
  assert.doesNotMatch(renderToStaticMarkup(view(fixtureMarket(), { market: fixtureCoinMarket({ pool, liquidity_usd: null }) })), /Liquidity/);
});

test("the coin page reads the coin market on Home's public root, keyed by the sale's coin", () => {
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  client.setQueryData([...queryKeys.home.all, "market", detail.presale.sale_token], fixtureCoinMarket());
  const html = renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} />));
  assert.match(html, /<dt>FDV<\/dt><dd>.*\$412\.7M/);
  assert.match(html, /<span>Price<\/span><strong>—<\/strong>/);
  assert.doesNotMatch(html, /\$0\.0137/);
  // Another coin's answer is never drawn.
  client.setQueryData([...queryKeys.home.all, "market", detail.presale.sale_token], fixtureCoinMarket({ coin_type: "0x2::other::OTHER" }));
  assert.doesNotMatch(renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} />)), /FDV|\$0\.0137/);
  client.clear();
});

test("a graduated pool shows a skeleton until its current close is confirmed", () => {
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const sale = { ...detail.presale, price_usd: null };
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const market = fixtureCoinMarket({ pool, price_usd: null, price_as_of_ms: null });
  client.setQueryData([...queryKeys.home.all, "market", sale.sale_token], market);
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale_id}`, "24h"), {
    coin_type: sale.sale_token,
    quote: { coin_type: market.quote.type, symbol: market.quote.symbol, price: "0.0123", as_of_ms: FIXTURE_NOW },
  });
  const html = renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={sale} terms={detail.terms} />));
  // The circulating supply and the rate make the market cap the headline; the price waits under it.
  // The 24h move keeps its space, unseen, between the cap and the price.
  const dashed = /<span>Market cap<\/span><strong><span aria-hidden="true" class="text">00\.0K<\/span><\/strong><span class="priceChange" data-held="true" aria-hidden="true">[^<]*<span>24h<\/span><\/span><span class="capPrice" data-cap-price=""><span class="sr-only">Price <\/span><strong><span aria-hidden="true" class="text">00\.0K<\/span><\/strong>/;
  assert.match(html, dashed);
  assert.doesNotMatch(html, /\+\$0\.0137/);
  // The chart's axis reads the same market cap.
  assert.match(html, /<h2[^>]*>Market cap<\/h2>/);
  // Without a circulating supply the price leads, as before.
  client.setQueryData([...queryKeys.home.all, "market", sale.sale_token], { ...market, supply: null });
  const priced = renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={sale} terms={detail.terms} />));
  assert.match(priced, /<span>Price<\/span><strong><span aria-hidden="true" class="text">00\.0K<\/span><\/strong>/);
  assert.match(priced, /data-cap-price="" aria-hidden="true"><\/span>/, "the shared price row retains an empty slot");
  assert.doesNotMatch(priced, /<h2[^>]*>Market cap/);
  // The currency switch names the unit, so the chart beside the row may drop its unit title.
  assert.match(html, /data-unit-shown/);
  client.clear();
});

test("while the dollar rate is read, a sale with a supply already leads with a waiting market cap", async () => {
  const { priceQuery } = await import("#web/components/social/prices/price-client.ts");
  const { quotePriceType } = await import("@blast/core/web/contracts/create.ts");
  // A SUI-quoted sale: its dollar rate is read, where USDC is at par from the first paint.
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl", { asSui: true });
  const sale = { ...detail.presale, price_usd: null };
  const quote = { type: sale.quote_type, symbol: "SUI", decimals: 9 };
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const market = fixtureCoinMarket({ quote, pool, price_usd: null, price_as_of_ms: null });
  client.setQueryData([...queryKeys.home.all, "market", sale.sale_token], market);
  client.setQueryData(queryKeys.prices.history(`presale:${sale.presale_id}`, "24h"), {
    coin_type: sale.sale_token,
    quote: { coin_type: quote.type, symbol: "SUI", price: "0.0123", as_of_ms: FIXTURE_NOW },
  });
  const render = () => renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={sale} terms={detail.terms} />));
  const rateKey = priceQuery({ kind: "coin", id: quotePriceType(quote.type), window: "1h" }).queryKey;
  const reading = render();
  // No rate yet: the labels are the ones the rate will fill, so nothing renames when it lands.
  assert.match(reading, /<span>Market cap<\/span><strong><span aria-hidden="true" class="text">00\.0K<\/span><\/strong><span class="priceChange" data-held="true"/);
  assert.match(reading, /<h2[^>]*>Market cap<\/h2>/);
  assert.doesNotMatch(reading, /<span>Price<\/span>/);
  // The rate lands: the same labels (the figure waits on the pool's confirmed close).
  client.setQueryData(rateKey, { price_usd: "2.5", price_as_of_ms: Date.now() } as never);
  const rated = render();
  assert.match(rated, /<span>Market cap<\/span>/);
  assert.match(rated, /<h2[^>]*>Market cap<\/h2>/);
  assert.doesNotMatch(rated, /<span>Price<\/span>/);
  // The read ends with no rate: the price leads in SUI, and the chart plots it.
  client.setQueryData(rateKey, { price_usd: null, price_as_of_ms: Date.now() } as never);
  const unrated = render();
  assert.match(unrated, /<span>Price<\/span>/);
  assert.match(unrated, /<h2[^>]*>Price<\/h2>/);
  assert.doesNotMatch(unrated, /<span>Market cap<\/span>/);
  client.clear();
});

test("a sale with no coins in circulation leads with the price while its rate is read", () => {
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl", { asSui: true });
  const sale = { ...detail.presale, price_usd: null };
  const quote = { type: sale.quote_type, symbol: "SUI", decimals: 9 };
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const market = fixtureCoinMarket({ quote, pool, price_usd: null, price_as_of_ms: null, supply: { total: "1000000000000000000", escrowed: "1000000000000000000", circulating: "0" } });
  client.setQueryData([...queryKeys.home.all, "market", sale.sale_token], market);
  const html = renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={sale} terms={detail.terms} />));
  // A zero supply has no market cap, so the label it would rename to is never shown.
  assert.match(html, /<span>Price<\/span>/);
  assert.doesNotMatch(html, /<span>Market cap<\/span>|<h2[^>]*>Market cap/);
  client.clear();
});

test("the price row says it shows the unit only when a visible figure or the currency switch names it", async () => {
  const { MarketPriceRow } = await import("#web/components/social/bonding/CoinHeaderParts.tsx");
  const unitShown = (html: string) => /data-unit-shown/.test(html);
  assert.equal(unitShown(renderToStaticMarkup(<MarketPriceRow price="—" />)), false);
  assert.equal(unitShown(renderToStaticMarkup(<MarketPriceRow price="$0.40" priceNamesUnit />)), true);
});

const SWAP_CHART = "/api/social/prices?source=pool_swaps";
const UNCHARTED = "No price history for this pool yet";

test("a pending market holds the compact chart and waits to request history until the pool is known", async (t) => {
  const client = createTestQueryClient();
  const { presale, terms } = fixtureDetail("kstl");
  const sale = { ...presale, venue: "bluefin" };
  const market = Promise.withResolvers<Response>();
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    requests.push(url.pathname);
    if (url.pathname === "/api/social/home/market") return market.promise;
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <SaleMarket sale={sale} terms={terms} nowMs={FIXTURE_NOW} />)));
  assert.ok(container.querySelector('[data-compact-chart] [data-timing-state="pending"] [aria-label="Loading price history"]'));
  assert.ok(container.querySelector('[aria-hidden="true"] [aria-label="Price currency"] button:disabled'));
  assert.ok(!requests.includes("/api/social/prices"), "the fallback history waits for the market read");

  await act(async () => { market.resolve(Response.json(fixtureCoinMarket())); });
  await waitFor(() => requests.includes("/api/social/prices"), "the price history request");
  assert.equal(container.querySelector("[data-compact-chart]"), null);
  assert.ok(container.querySelector('[aria-label="Chart range"]'), "no pool opens the existing sale price chart");
});

for (const sameSize of [true, false]) test(`on the coin page a pending market keeps the candles the press drew, as a picture, until the live chart takes them over${sameSize ? "" : " on another size, with no price from before them"}`, async (t) => {
  installNoopCanvas({ window: testWindow }, (text) => text.length * 8);
  const { LIVE_CHART_CONTROLS, saleOpeningControls } = await import("#web/components/launchpad/chart/chart-model.ts");
  const { poolCandlesKey, readPoolCandles } = await import("../social/coins/pool-candles.ts");
  const { chartPriceRead } = await import("#web/components/launchpad/chart/chart-live-price.ts");
  const { priceQuery } = await import("../social/prices/price-client.ts");
  const { quotePriceType } = await import("@blast/core/web/contracts/create.ts");
  const answer = JSON.parse(readFileSync(new URL("../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-candles-cetus.json", import.meta.url), "utf8"));
  const now = answer.provenance.timestamp_ms + 400;
  t.mock.method(Date, "now", () => now);
  // A pool of its own each: a chart that closes tells the pool's next one what it knew.
  const poolKey = `cetus:0x${(sameSize ? "9" : "8").repeat(64)}`;
  // The page's clock runs up to 30 seconds behind: around the age where the size changes, its chart opens on the one before.
  const launched = sameSize ? now - 60 * 86_400_000 : now - 798 * candleIntervalMs("15m") - 10_000;
  const nowMs = sameSize ? now : now - 30_000;
  const coin = { ...fixtureMarket(), launched_ms: launched, pool_key: poolKey, live_inputs: { circulating_supply: "1000000000000000000" } };
  const controls = saleOpeningControls(coin.launched_ms, now);
  const requests: string[] = [];
  const market = Promise.withResolvers<Response>();
  const seen: number = answer.provenance.checkpoint;
  const asked: (string | null)[] = [];
  const recovery = Promise.withResolvers<void>();
  const page = (interval: CandleInterval, checkpoint: number, close: string = answer.candles[0].close) => Response.json({ ...answer, migration: null, interval, provenance: { ...answer.provenance, checkpoint, observed_ms: now, lag_ms: 400 },
    candles: Array.from({ length: 12 }, (_, index) => ({ ...answer.candles[0], open: close, high: close, low: close, close, bucket_start: candleBucketStart(interval, now) - (11 - index) * candleIntervalMs(interval), interval })) });
  const fetch = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input), "https://blast.test");
    requests.push(pathname);
    if (pathname === "/api/social/home/market") return market.promise;
    // A quiet pool: nobody traded it lately, so a first visit opens on its history.
    if (pathname.endsWith("/trades")) return Response.json({ provenance: { ...answer.provenance, observed_ms: now, lag_ms: 400 }, trades: [] });
    if (sameSize || !pathname.endsWith("/candles") || searchParams.get("interval") !== "15m") return new Promise<Response>(() => {});
    asked.push(searchParams.get("at"));
    if (!searchParams.has("at")) return page("15m", seen - 5, "1");
    await recovery.promise;
    return page("15m", seen + 1, "3");
  });
  const { interval } = controls;
  assert.notEqual(interval, "15m", "a listed coin's size would not do");
  fetch.mock.mockImplementationOnce(async () => page(interval, seen));
  const client = createTestQueryClient({ queries: { gcTime: 60_000, staleTime: 60_000 } });
  client.setQueryData(queryKeys.appHome("24h"), { as_of: { timestamp_ms: now }, columns: { new: [], graduating: [], graduated: [coin] } } as never);
  client.setQueryData(poolCandlesKey(poolKey, controls), await readPoolCandles(poolKey, controls, new AbortController().signal, null));
  client.setQueryData(poolCandlesKey(poolKey, LIVE_CHART_CONTROLS), await readPoolCandles(poolKey, LIVE_CHART_CONTROLS, new AbortController().signal, null));
  client.setQueryData(priceQuery({ kind: "coin", id: quotePriceType(coin.quote.type), window: "1h" }).queryKey, { price_usd: "1", price_as_of_ms: now } as never);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const { presale, terms } = fixtureDetail("kstl");
  await act(async () => root.render(withQueryClient(client, <SaleMarket sale={{ ...presale, venue: "cetus", launched_ms: coin.launched_ms }} terms={terms} nowMs={nowMs} header={{ coin: { key: "coin", iconUrl: null, symbol: "COIN" }, identity: null, meta: { addresses: null, chips: null } } as never} />)));
  await waitFor(() => container.querySelector("[inert] [data-kline-plot]"), "the press's candles", 3_000);
  assert.equal(container.querySelector('[aria-label="Loading price history"]'), null);
  assert.ok(requests.includes("/api/social/home/market"), "the market is still on its way");
  assert.ok(container.querySelector("[data-cap-label]"), "the header holds the market cap's place, which sets a phone's plot height");
  assert.ok(container.querySelector("[data-cap-price]"), "the presale price keeps its own column");
  assert.deepEqual([...container.querySelectorAll("[data-header-facts] dt")].map((cell) => cell.textContent),
    ["24h volume", "Liquidity", "Holders", "ATH", "Supply"], "all five facts keep their places while the pool loads");
  assert.ok(!requests.some((path) => path.endsWith("/candles")), "the picture reads nothing");
  assert.ok(container.querySelector("[inert] [data-kline-plot]"));
  await act(async () => { market.resolve(Response.json(fixtureCoinMarket({ quote: coin.quote, pool: { id: poolKey.slice("cetus:".length), venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: now } }))); });
  if (!sameSize) {
    const prices = new Set<string | null>();
    const price = () => { const shown = chartPriceRead(poolKey)?.price ?? null; prices.add(shown); return shown; };
    await waitFor(() => { price(); return asked.length === 2; }, "the second read", 3_000);
    assert.deepEqual(asked, [null, String(seen)], "an older answer is asked for again, up to what the picture showed");
    assert.equal(price(), null, "the older answer names no price while the newer one is on its way");
    await act(async () => recovery.resolve());
    await waitFor(() => price() === "3", "the current price", 3_000);
    assert.deepEqual([...prices], [null, "3"]);
  }
  await waitFor(() => { const plot = container.querySelector("[data-kline-plot]"); return plot && !plot.closest("[inert]"); }, "the live chart", 3_000);
  assert.equal(container.querySelectorAll("[data-kline-plot]").length, 1);
  if (sameSize) assert.ok(container.textContent!.includes(interval), "on the size the picture had");
});

// A graduated sale's Checks need Top 10 and the dev, which ride only the row details. The market
// details carry no `trader_stats`, so the coin page asked for them and drew no Checks at all.
test("a graduated sale's coin read asks for the row details, which carry its trader stats", async (t) => {
  const client = createTestQueryClient();
  const { presale, terms } = fixtureDetail("kstl");
  const asked: URLSearchParams[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname === "/api/social/home/coins") asked.push(url.searchParams);
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <SaleMarket sale={presale} terms={terms} nowMs={FIXTURE_NOW} />)));
  await waitFor(() => asked.length > 0, "the coin read");
  assert.equal(asked[0]!.get("trader_stats"), "1");
  assert.deepEqual(asked[0]!.getAll("presale"), [presale.presale_id]);
});

const LAST_TRADE = { cursor: "9:0:0:0", timestampMs: FIXTURE_NOW, side: "buy", quoteAmount: 2_500_000n } as const;

/** A graduated sale's market on a pool of `venue`, its last trade known, with every read but `candles` answering not found. */
async function mountGraduatedSale(t: test.TestContext, venue: string, ready: string | (() => boolean), candles?: (interval: CandleInterval) => Response) {
  // A market socket that stays quiet.
  const live = installLiveSocket();
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const pool = { id: `0x${"9".repeat(64)}`, venue, coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  client.setQueryData([...queryKeys.home.all, "market", detail.presale.sale_token], fixtureCoinMarket({ pool }));
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input) === LIVE_TICKET_PATH) return liveTicket();
    const url = new URL(String(input), "https://blast.test");
    asked.push(url.pathname + (url.searchParams.get("source") ? `?source=${url.searchParams.get("source")}` : ""));
    if (candles && url.pathname.endsWith("/candles")) return candles(url.searchParams.get("interval") as CandleInterval);
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    live.restore();
  });
  await act(async () => root.render(withQueryClient(client,
    <ChartTradeContext value={{ trade: LAST_TRADE, poolKey: null, receivedAt: null, decimals: 6, symbol: "USDC", placement: "headline" }}>
      <SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} />
    </ChartTradeContext>)));
  await waitFor(() => typeof ready === "string" ? document.body.textContent!.includes(ready) : ready(), "the settled chart", 5_000);
  return {
    lastTrades: [...container.querySelectorAll("[data-chart-last-trade]")].map((trade) => trade.getAttribute("data-chart-last-trade")),
    asked, headline: container.querySelector('[aria-label="Price chart"] strong')?.textContent, shared: `/api/launchpad/market/pools/${venue}/${pool.id}/candles`,
    priceTiming: container.querySelector("[data-cap-price]")?.closest("[data-timing-state]")?.getAttribute("data-timing-state"),
  };
}

test("a graduated sale charts its verified pool on the shared market read, and shows the empty state when that read does not know the pool", async (t) => {
  const { asked, headline, shared, priceTiming, lastTrades } = await mountGraduatedSale(t, "bluefin", UNCHARTED);
  assert.deepEqual(lastTrades, ["headline"], "no chart can carry the last trade, so the header names it");
  assert.equal(headline, "—", "a pool without a chart has no figure on its way");
  assert.ok(asked.includes(shared), "the verified venue and pool id select the candles");
  assert.equal(asked.filter((path) => path === shared).length, 1);
  assert.ok(!asked.includes(SWAP_CHART), "never the database swap candles");
  assert.equal(priceTiming, "pending", "a pool the chart service does not know cannot confirm an empty price");
});

/** On 2026-12-23 a graduated presale named its last trade in the header while a launched coin had it on the chart. */
test("a graduated sale with a chart puts its last trade on the chart, and only there", async (t) => {
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  installNoopCanvas({ window: testWindow }, (text) => text.length * 8);
  const { lastTrades } = await mountGraduatedSale(t, "bluefin", () => document.querySelector("[data-kline-plot]") !== null, (interval) => Response.json({
    provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 1, timestamp_ms: FIXTURE_NOW, observed_ms: FIXTURE_NOW, lag_ms: 0 },
    interval, migration: null,
    candles: [{
      bucket_start: candleBucketStart(interval, FIXTURE_NOW), interval, open: "1", high: "1", low: "1", close: "1",
      volume_quote: "1000000000", volume_meme: "1000000000", volume_usd: null, buys: 1, sells: 0, trades: 1,
    }],
  }));
  assert.deepEqual(lastTrades, ["candle"]);
  assert.equal(document.querySelector("[data-attached]"), null, "the feed does not name the trade's pool, so the flag points at no candle");
});

test("a graduated sale on a venue the shared market feed does not index shows the empty state", async (t) => {
  const { asked, headline, shared } = await mountGraduatedSale(t, "aftermath", "Price history isn’t tracked for this pool");
  assert.equal(headline, "—");
  assert.doesNotMatch(document.body.textContent!, /first recorded swap/);
  assert.ok(!asked.includes(shared), "the shared read is never asked for a pool it cannot key");
  assert.ok(!asked.includes(SWAP_CHART), "never the database swap candles");
});

test("the market reads slow to a minute while the live screen hears the coin's stats, and keep 15 s when it drops or a read fails", async () => {
  const { marketPoll } = await import("./sale-market-poll.ts");
  const query = (status: "success" | "error") => ({ state: { status, dataUpdatedAt: FIXTURE_NOW, errorUpdatedAt: 0, dataUpdateCount: 5, errorUpdateCount: 0 } }) as never;
  const within = (ms: number, base: number) => ms >= base && ms <= base * 1.2;
  assert.ok(within(marketPoll(true)(query("success")) as number, 60_000));
  assert.ok(within(marketPoll(true)(query("error")) as number, 15_000), "a failed read retries at the usual pace");
  assert.ok(within(marketPoll(false)(query("success")) as number, 15_000));
});

test("a resting read's age is no delay while the live screen hears the coin; a failed read still says so", () => {
  const late = FIXTURE_NOW + 61_000;
  assert.match(renderToStaticMarkup(view(fixtureMarket(), { nowMs: late })), /Updates delayed/);
  assert.doesNotMatch(renderToStaticMarkup(view(fixtureMarket(), { nowMs: late, listening: true })), /Updates delayed/);
  assert.match(renderToStaticMarkup(view(fixtureMarket(), { nowMs: late, listening: true, failed: true })), /Updates delayed/);
});

test("the live coin's FDV, holders and day's volume replace the last read's", () => {
  const coin = fixtureMarket();
  const live = { poolKey: "cetus:0x9", checkpoint: 9, lifecycle: "migrated", holderRead: { holders: 1_204, checkpoint: 9, atMs: FIXTURE_NOW + 1 }, fdvUsd: "1250000.5", volumeUsd: "8400.25", volumeComplete: true, changeBps: null };
  const html = renderToStaticMarkup(view(coin, { market: fixtureCoinMarket(), live, chart: () => <section>Chart fixture</section> }));
  assert.match(html, /<dt>FDV<\/dt><dd>.*\$1\.25M/);
  assert.match(html, /<dt>Holders<\/dt><dd>[^<]*1,204/);
  assert.match(html, /<dt>Volume 24h<\/dt><dd>\$8\.4K<\/dd>/);
  const short = renderToStaticMarkup(view(coin, { live: { ...live, volumeComplete: false }, chart: () => null }));
  assert.match(short, /<dt>Volume 24h<\/dt><dd><span title="24h volume: \$8\.4K \(priced subtotal\)"><span aria-hidden="true">\$8\.4K<\/span>/, "a partial sum keeps its figure and says it is a priced subtotal");
  // Missing live figures keep the read's.
  const partial = renderToStaticMarkup(view(coin, { market: fixtureCoinMarket(), live: { ...live, fdvUsd: null, volumeUsd: null }, chart: () => null }));
  assert.match(partial, /<dt>FDV<\/dt><dd>.*\$412\.7M/);
});

test("a graduated pool waits for proof of its price and names its move as the last 24 hours", async (t) => {
  const { publishChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
  // A chart of history, picked before: a first visit would try 1 second candles, which this test does not serve.
  window.localStorage.setItem("blast.coin-chart.controls", "range=all");
  t.after(() => window.localStorage.removeItem("blast.coin-chart.controls"));
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const poolKey = `${pool.venue}:${pool.id}`;
  const market = fixtureCoinMarket({ pool, price_usd: null });
  client.setQueryData([...queryKeys.home.all, "market", detail.presale.sale_token], market);
  client.setQueryData(["coin-all-time-high", market.coin_type], { price: "0.002", usd: null, firstUsd: 1.596 / 10 ** market.decimals });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input).startsWith("/api/social/home/market?")) return Response.json(market);
    if (String(input).startsWith("/api/social/prices?") && String(input).includes("opens=1")) return Response.json({
      window: "24h", clock_ms: FIXTURE_NOW, as_of: { checkpoint: market.as_of.checkpoint, timestamp_ms: FIXTURE_NOW, lag_ms: 0 },
      prices: [{
        presale_id: null, coin_type: market.coin_type, tier: "5m", from_ms: 0, points: [], price_usd: "0.4", price_as_of_ms: FIXTURE_NOW,
        price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
        opens: { "1h": "0.4", "6h": "0.32", "24h": "0.532", "7d": "0.1", "30d": null },
      }],
    });
    return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(poolKey, null);
    client.clear();
    container.remove();
  });
  // A pool price in atoms per atom: 0.0004127 is $0.4127 a token (9 and 6 decimals, USDC at par before its first streamed rate).
  const publish = (price: string, checkpoint: number, behindFence?: true, retained?: true) => act(async () => publishChartPrice(poolKey, {
    poolKey, cursor: null, price, behindFence, retained,
    provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint, timestampMs: FIXTURE_NOW + checkpoint, observedAt: FIXTURE_NOW + checkpoint, lagMs: 0 } as never,
  }));
  await act(async () => root.render(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} />)));
  const headline = () => container.querySelector("[data-cap-price]")?.closest("[data-timing-state]");
  assert.equal(headline()?.getAttribute("data-timing-state"), "pending", "no USD price does not confirm that the quote is absent");
  const publishEmpty = (timestampMs: number | null) => act(async () => publishChartPrice(poolKey, {
    price: null,
    provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 4, timestampMs, observedAt: FIXTURE_NOW + 1, lagMs: 0 },
  }));
  for (const olderOrUnstamped of [null, FIXTURE_NOW - 1, FIXTURE_NOW]) {
    await publishEmpty(olderOrUnstamped);
    assert.equal(headline()?.getAttribute("data-timing-state"), "pending");
  }
  await publishEmpty(FIXTURE_NOW + 1);
  assert.equal(headline()?.getAttribute("data-timing-state"), "settled", "an empty read past the latest known pool change counts");
  await act(async () => publishChartPrice(poolKey, null));
  assert.equal(headline()?.getAttribute("data-timing-state"), "pending", "expired proof no longer counts");
  await publish("0.0004127", -1, true, true);
  assert.equal(container.querySelector("[data-cap-price]")?.textContent, "Price $0.4127", "a tab shown again keeps its last price, whatever the pool did since");
  await publish("0.0004127", -1);
  assert.equal(container.querySelector("[data-cap-price]")?.textContent, "Price $0.4127", "a first answer from before the pool's last change does not blank it");
  assert.equal(headline()?.getAttribute("data-timing-state"), "pending", "and does not confirm it");
  await publish("0.0004127", 5, true);
  assert.equal(container.querySelector("[data-cap-price]")?.textContent, "Price $0.4127", "the last price stays visible while the feed catches up");
  assert.equal(headline()?.getAttribute("data-timing-state"), "pending");
  await publish("0.0004127", 6);
  // The move is the shown price against the read's price 24 hours back ($0.399), not the read's own move. The market
  // cap leads, so the move is its percentage alone; the price sits small under it.
  await waitFor(() => /\+3\.43% 24h/.test(container.textContent ?? ""), "the day's move", 5_000);
  assert.equal(container.querySelector("[data-cap-price]")?.textContent, "Price $0.4127");
  assert.equal(headline()?.getAttribute("data-timing-state"), "settled");
  assert.doesNotMatch(container.textContent!, /today/);
  const daily = () => rangeMove(container);
  assert.equal(daily(), "1D+3.43%");
  await publish("0.000798", 7);
  await waitFor(() => /\+100% 24h/.test(container.textContent ?? ""), "the move follows the next trade", 5_000);
  assert.equal(daily(), "1D+100%");
  // Every period follows the same trade ($0.798), and a sale without a month of prices keeps its shortcut.
  assert.deepEqual(rangeMoves(container), ["1D+100%", "1W+698%", "1M", "3M—", "1Y—", "All−50%"]);
  // The price line in the quote coin: the move still follows the live price in dollars, as the market cap above it does.
  const currency = container.querySelector<HTMLSelectElement>('select[aria-label="Price currency"]');
  assert.ok(currency);
  await act(async () => {
    currency.value = "quote";
    currency.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.equal(currency.value, "quote");
  assert.match(container.textContent!, /\+100% 24h/, "the quote-coin view keeps the live move");
  // Two minutes after the last read the day's open may be on the other side of the price, as after a return whose read fails.
  const shown = () => [...container.querySelectorAll('[class*="priceChange"]:not([data-held])')].map((slot) => slot.textContent).join();
  const read = client.getQueryCache().find({ queryKey: [...queryKeys.home.all, "market", detail.presale.sale_token] })!;
  const answered = (dataUpdatedAt: number, more = {}) => act(async () => read.setState({ dataUpdatedAt, ...more }));
  assert.match(shown(), /24h/);
  await answered(Date.now() - 130_000, { status: "error", error: new Error("The market is down"), errorUpdatedAt: Date.now() });
  await waitFor(() => !/\d/.test(shown()), "no move from an open of over two minutes ago", 5_000);
  assert.equal(daily(), "1D+100%", "the day's tile keeps the headline's opening price before one of the same age (+50%)");
  assert.equal(rangeMove(container, "7d"), "1W+698%", "and the other periods measure from that read");
  await publish("0.000798", 7, true);
  assert.equal(daily(), "1D+100%", "nor while nothing confirms the price");
  await publish("0.000798", 7);
  await answered(Date.now() - 250_000);
  const opens = client.getQueryCache().find({ queryKey: queryKeys.prices.opens(market.coin_type) })!;
  await act(async () => opens.setState({ dataUpdatedAt: Date.now() - 250_000 }));
  await waitFor(() => daily() === "1D—", "no period from opening prices of over four minutes ago", 5_000);
  await act(async () => opens.setState({ dataUpdatedAt: Date.now() }));
  await answered(Date.now(), { status: "success", error: null });
  await waitFor(() => /\+100% 24h/.test(shown()), "the move again once the market is read", 5_000);
  assert.equal(daily(), "1D+100%");
  await publish("0.000399", 8, true);
  assert.match(shown(), /^0\.00% 24h/);
  assert.equal(daily(), "1D0.00%", "the tile is the headline's own move, whatever confirms its price");
  await publish("0.000798", 9);
  // The answer came just now from a server two minutes behind the chain.
  const lagging = { ...market, as_of: { ...market.as_of, lag_ms: 130_000 } };
  await act(async () => void client.setQueryData(read.queryKey, lagging));
  await waitFor(() => !/\d/.test(shown()), "no move from a server that is two minutes behind", 5_000);
  await act(async () => void client.setQueryData(read.queryKey, market));
  await act(async () => publishChartPrice(poolKey, null));
  assert.equal(daily(), "1D+3.42%", "a price that ended measures no day: the market read's own move stands");
});

// This fails if a price that cannot be told in dollars makes the market's old move newer than the tiles' own read, or that read shows a dash because its opening prices did not come with it.
for (const opens of [{ "1h": "1", "6h": "1", "24h": "1", "7d": "1", "30d": "1" }, undefined]) test(`a graduated sale's tile takes its own newer read${opens ? "" : " without opening prices"} over the market's old move while the quote's rate is missing`, async (t) => {
  const { publishChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const poolKey = `${pool.venue}:${pool.id}`;
  const base = fixtureCoinMarket({ pool });
  const market = { ...base, quote: { ...base.quote, type: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 }, as_of: { ...base.as_of, checkpoint: 100, timestamp_ms: Date.now(), lag_ms: 0 } };
  const marketKey = [...queryKeys.home.all, "market", detail.presale.sale_token];
  client.setQueryData(marketKey, market);
  const read = () => client.setQueryData(coinOpensQuery(market.coin_type).queryKey, { clockMs: Date.now(), asOf: { checkpoint: 110, timestamp_ms: Date.now(), lag_ms: 0 }, price: {
    presale_id: null, coin_type: market.coin_type, tier: "5m", from_ms: 0, points: [], price_usd: "0.95", price_as_of_ms: 1,
    price_24h_usd: "1", change_24h_bps: -500, day_open_usd: null, day_open_ms: null, opens,
  } });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(poolKey, null);
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} />)));
  const daily = () => rangeMove(container);
  await waitFor(() => daily() === "1D+3.42%", "the market's day", 5_000);
  await act(async () => void read());
  await waitFor(() => daily() === "1D−5.00%", "the newer read's, from its first moment", 5_000);
  await act(async () => publishChartPrice(poolKey, {
    poolKey, cursor: null, price: "0.5",
    provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 120, timestampMs: FIXTURE_NOW + 1, observedAt: FIXTURE_NOW + 1, lagMs: 0 } as never,
  }));
  await act(async () => client.getQueryCache().find({ queryKey: marketKey })!.setState({ dataUpdatedAt: Date.now() - 150_000 }));
  await waitFor(() => daily() === "1D−5.00%", "the tiles' own newer day", 5_000);
});

// This fails if a read on return, or any other of the two, asks a busy server again before the time it named.
test("a graduated sale's market reads wait as long as a busy server asks", async (t) => {
  const { PublicError } = await import("#web/lib/errors.ts");
  const { coinMarketQuery } = await import("#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts");
  const { coinPageQuery } = await import("../social/coin-home/home-client.ts");
  const { presale } = fixtureDetail("kstl");
  const busy = new PublicError("Busy.", { httpStatus: 503, retryAfterSeconds: 5 });
  for (const { retryDelay } of [coinMarketQuery(presale.sale_token), coinPageQuery({ coinType: presale.sale_token, presaleId: presale.presale_id })]) {
    assert.ok(typeof retryDelay === "function" && retryDelay(0, busy) >= 5_000);
  }
  const { QueryObserver } = await import("@tanstack/react-query");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let asked = 0;
  t.mock.method(globalThis, "fetch", async () => { asked++; return Response.json({ error: { code: "rate_limited" } }, { status: 503, headers: { "retry-after": "5" } }); });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  t.after(() => client.clear());
  for (const options of [coinMarketQuery(presale.sale_token), coinPageQuery({ coinType: presale.sale_token, presaleId: presale.presale_id })]) {
    asked = 0;
    const open = async () => {
      const close = new QueryObserver<unknown>(client, options as never).subscribe(() => undefined);
      await waitFor(() => (client.getQueryState(options.queryKey)?.fetchFailureCount ?? 0) > 0, "the refusal", 5_000);
      const failure = client.getQueryState(options.queryKey)!.fetchFailureReason;
      close();
      return failure;
    };
    await open();
    assert.equal(asked, 1);
    now += 2_000;
    const standing = await open();
    assert.equal(asked, 1, "the page opened again asks nothing while the wait runs");
    assert.ok(standing instanceof PublicError && standing.retryAfterSeconds === 3 && standing.httpStatus === 503);
    now += 3_000;
    await open();
    assert.equal(asked, 2, "and asks once it is over");
  }
  // A last refusal ends the read; the page's own timer keeps the wait too.
  const { marketPoll } = await import("./sale-market-poll.ts");
  const refused = { status: "error", dataUpdatedAt: 0, errorUpdatedAt: now, dataUpdateCount: 1, errorUpdateCount: 1, error: new PublicError("Busy.", { httpStatus: 429, retryAfterSeconds: 45 }) };
  assert.equal(marketPoll(false)({ state: refused }), 45_000);
});

test("on the live screen, a graduated sale's market reads slow down once the stream carries the coin's stats, and speed up when it drops", async (t) => {
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const live = installLiveSocket();
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const poolKey = `${pool.venue}:${pool.id}`;
  const market = fixtureCoinMarket({ pool });
  const marketKey = [...queryKeys.home.all, "market", detail.presale.sale_token];
  const coins = {
    // With its trader stats, so the row keeps the market pace (a row without them re-reads fast).
    coins: [{ ...fixtureMarket(), trader_stats: { top10_bps: 1_000, dev: null, net_usd: null, net_as_of_ms: null } }], missing: [], clock_ms: FIXTURE_NOW, window: "24h",
    as_of: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 }, pool_volumes: {},
  };
  client.setQueryData(marketKey, market);
  const reads = { market: 0, coins: 0 };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input) === LIVE_TICKET_PATH) return liveTicket();
    if (String(input).startsWith("/api/social/home/market?")) reads.market++;
    if (String(input).startsWith("/api/social/home/coins?")) reads.coins++;
    if (String(input).startsWith("/api/social/home/market?")) return Response.json(market);
    if (String(input).startsWith("/api/social/home/coins?")) return Response.json(coins);
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    live.restore();
  });
  const { pollInterval } = await import("#web/lib/query/polling.ts");
  // The period each market read's timer follows now: 15 or 60 (s).
  const keys = [marketKey, coinsByIdsQuery([detail.presale.presale_id], "24h", 100, "row").queryKey];
  const timers = () => keys.map((key) => {
    const query = client.getQueryCache().find({ queryKey: key, exact: true })!;
    const interval = query.observers[0]!.options.refetchInterval;
    const ms = typeof interval === "function" ? interval(query as never) : interval;
    return [15_000, 60_000].find((base) => ms === pollInterval(base, query)) ?? ms;
  });
  await act(async () => root.render(withQueryClient(client, <LiveScreen enabled><SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} /></LiveScreen>)));
  await waitFor(() => live.sockets.some((socket) => socket.query.getAll("pool").includes(poolKey)), "the stream joins the chart's pool", 5_000);
  assert.deepEqual(timers(), [15_000, 15_000], "connecting: the reads keep their timer");
  const socket = live.sockets.find((each) => each.query.getAll("pool").includes(poolKey))!;
  const provenance = (checkpoint: number) => ({ network: "mainnet", deployment_fingerprint: null, checkpoint, timestamp_ms: FIXTURE_NOW + checkpoint, observed_ms: FIXTURE_NOW + checkpoint, lag_ms: 0 });
  await act(async () => {
    socket.emit("status", { state: "live", pool_key: poolKey, checkpoint: 10, cursor: "10:0:0:0", provenance: provenance(10) });
    // The relay takes `set`, so the page's quote coin joins this socket rather than a new one.
    socket.emit("hint", { type: "hello", set: true, provenance: provenance(1) });
    socket.emit("stats", {
      type: "coin_stats", coin: detail.presale.sale_token, pool_key: poolKey, checkpoint: 11, timestamp_ms: FIXTURE_NOW + 11, cursor: "11:0:0:0",
      provenance: provenance(11), holders: 1_204, market: { fdv_usd: "1250000.5" }, volume_24h: { usd: "8400.25", usd_complete: false },
    });
  });
  await waitFor(() => /FDV\$1\.25M/.test(container.textContent ?? ""), "the live FDV", 5_000);
  assert.match(container.textContent!, /Volume 24h\$8\.4K/, "the frame's volume_24h, by Home's rule");
  assert.deepEqual(timers(), [60_000, 60_000], "live with the coin's stats: a read a minute");
  assert.equal(live.sockets.length, 1, "the chart's socket, not a second one");
  assert.deepEqual(socket.query.getAll("pool"), [poolKey], "the stream is not widened");
  // Back after five minutes: the day's open and the row are both read again at once, not at the next poll.
  t.after(() => focusManager.setFocused(undefined));
  for (const key of keys) client.getQueryCache().find({ queryKey: key, exact: true })!.setState({ dataUpdatedAt: Date.now() - 300_000 });
  const before = { ...reads };
  await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
  await waitFor(() => reads.market === before.market + 1 && reads.coins === before.coins + 1, "both reads on return", 5_000);
  await act(async () => socket.drop());
  await waitFor(() => timers().every((each) => each === 15_000), "the 15 s timers resume", 5_000);
});

test("a graduated sale's header, tile and block say one move, from the newest opening price", async (t) => {
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
  const { publishChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  t.mock.method(MarketStreamHub.prototype, "observe", () => () => {});
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const poolKey = `${pool.venue}:${pool.id}`;
  const market = fixtureCoinMarket({ pool });
  client.setQueryData([...queryKeys.home.all, "market", detail.presale.sale_token], market);
  // The tiles' read answered, without a price: nothing is on its way.
  client.setQueryData(coinOpensQuery(market.coin_type).queryKey, { clockMs: Date.now(), asOf: { ...market.as_of, checkpoint: 1 }, price: null });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(poolKey, null);
    client.clear();
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  await act(async () => root.render(withQueryClient(client, <LiveScreen enabled><SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms}
    header={{ coin: { key: "coin", iconUrl: null, symbol: "COIN" }, identity: null, meta: { addresses: null, chips: null } } as never} /></LiveScreen>)));
  const publish = (price: string, checkpoint: number, at = FIXTURE_NOW + checkpoint, behindFence?: true) => act(async () => publishChartPrice(poolKey, {
    poolKey, cursor: null, price, behindFence,
    provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint, timestampMs: at, observedAt: at, lagMs: 0 } as never,
  }));
  const moves = () => [...container.querySelectorAll('[class*="priceChange"]:not([data-held])')].map((slot) => slot.textContent)[0] ?? "";
  // The row under the chart holds the names; each one's label says its move.
  const tile = () => /Price change (\S+)/.exec(container.querySelector('[data-return-window="24h"]')?.getAttribute("aria-label") ?? "")?.[1];
  await publish("0.0004127", 20);
  await waitFor(() => /\+3\.43% 24h/.test(moves()), "the market read's day before any message", 5_000);
  const block = () => [...container.querySelectorAll("[data-coin-flow] button[aria-pressed]")].map((button) => button.textContent).join(" ");
  const frame = (checkpoint: number) => act(async () => {
    for (const listener of listeners) listener.stats?.({ type: "coin_stats", coin: detail.presale.sale_token, pool_key: poolKey, checkpoint, timestamp_ms: Date.now(),
      cursor: `${checkpoint}:0:0:0`, provenance: {}, price: "0.0004127", quote_usd: { price: "1", expo: 0, publish_time: 1, age_ms: 0 }, market: { change_24h_bps: "5000" },
      windows: { "5m": { change_bps: "100", buys: 3, sells: 1, trades: 4 }, "1h": { change_bps: "200" }, "6h": { change_bps: "300" }, "24h": { change_bps: "5000", buys: 9, sells: 2, trades: 11 } } });
  });
  // Reviewed at 68ae7b459: on a coin's page an older opening price stood in the header and its tile after the stream sent a newer one. Here it did too.
  await frame(21);
  assert.deepEqual([moves(), tile(), block()], ["+50.00% 24h", "+50.00%", "5m+1.00% 1h+2.00% 6h+3.00% 24h+50.00%"], "the stream's newer opening price");
  assert.match(container.querySelector("[data-coin-flow]")!.textContent!, /Bought9 trades.*Sold2 trades/, "and its trades");
  await publish("0.0008254", 22);
  assert.deepEqual([moves(), tile(), block()], ["+200% 24h", "+200.00%", "5m+102% 1h+104% 6h+106% 24h+200%"], "at the next trade's price");
  // Reviewed at 61fb0238f: a price from before the day was measured from that day's later opening.
  await publish("0.0008254", 23, market.windows["24h"].from_ms - 1, true);
  assert.deepEqual([moves(), tile(), block()], ["", "unavailable", "5m— 1h— 6h— 24h—"], "no move");
});

test("on the live screen, a graduated sale keeps one socket: its trades open it and its pool joins by a set once known", async (t) => {
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const { usePresaleMarketStream } = await import("./use-presale-market-stream.ts");
  const live = installLiveSocket();
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl");
  const pool = { id: `0x${"7".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const poolKey = `${pool.venue}:${pool.id}`;
  let answer: (() => void) | null = null;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  let tickets = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input) === LIVE_TICKET_PATH) {
      tickets += 1;
      return liveTicket();
    }
    if (String(input).startsWith("/api/social/home/market?")) {
      await answered;
      return Response.json(fixtureCoinMarket({ pool }));
    }
    return Response.json({ error: { code: "not_found" } }, { status: 404 });
  });
  // The sale's trade feed subscribes the sale (as SaleTradeFeed does) around the market, which learns the pool.
  function Feed({ children }: Readonly<{ children: React.ReactNode }>) {
    usePresaleMarketStream(detail.presale.presale_id, () => {});
    return children;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    live.restore();
  });
  await act(async () => root.render(withQueryClient(client, <LiveScreen enabled><Feed><SaleMarket nowMs={FIXTURE_NOW} sale={detail.presale} terms={detail.terms} /></Feed></LiveScreen>)));
  await waitFor(() => live.sockets.length === 1, "the sale's trades open the socket", 5_000);
  const socket = live.sockets[0]!;
  assert.equal(socket.query.get("presale"), detail.presale.presale_id);
  assert.deepEqual(socket.query.getAll("pool"), [], "the pool is not known yet");
  await act(async () => socket.emit("hint", { type: "hello", set: true, provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 1, timestamp_ms: FIXTURE_NOW + 1, observed_ms: FIXTURE_NOW + 1, lag_ms: 0 } }));
  await act(async () => answer!());
  await waitFor(() => socket.sets().some((frame) => frame.pools.includes(poolKey)), "the pool joins by a set", 5_000);
  assert.equal(socket.sets().at(-1)!.presale, detail.presale.presale_id, "the sale's trades stay");
  assert.equal(tickets, 1, "one ticket");
  assert.equal(live.sockets.length, 1, "one socket");
});

/** The phone's move line under the chart (`PresaleMarketMove`). */
const chartFoot = (html: string) => /data-chart-foot="">([\s\S]*?)<\/div><\/section>/.exec(html)?.[1] ?? "";

test("a sale's move keeps its space only while it is on its way, beside the cap and on the phone's line", () => {
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  const render = (asSui: boolean, overrides: Partial<HomeCoinMarket> = {}) => {
    const client = createTestQueryClient();
    const detail = fixtureDetail("kstl", { asSui });
    const sale = { ...detail.presale, price_usd: null };
    const quote = asSui ? { type: sale.quote_type, symbol: "SUI", decimals: 9 } : undefined;
    const market = fixtureCoinMarket({ ...(quote && { quote }), pool, price_usd: null, price_as_of_ms: null, ...overrides });
    client.setQueryData([...queryKeys.home.all, "market", sale.sale_token], market);
    const html = renderToStaticMarkup(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={sale} terms={detail.terms} />));
    client.clear();
    return html;
  };
  const held = /<span class="priceChange" data-held="true" aria-hidden="true">/;
  // The dollar rate is still read (a SUI-quoted sale): both slots wait unseen.
  const reading = render(true);
  assert.match(chartFoot(reading), held);
  assert.match(reading, /<span>Market cap<\/span><strong><span aria-hidden="true" class="text">00\.0K<\/span><\/strong><span class="priceChange" data-held="true"/);
  assert.match(chartFoot(render(true, { supply: null })), held);
  // The rate is known (USDC at par), and the day's move waits for the pool's first confirmed price.
  const waiting = render(false);
  assert.match(chartFoot(waiting), held);
  const uncharted = render(false, { pool: { ...pool, venue: "other" } });
  assert.doesNotMatch(chartFoot(uncharted), /priceChange/);
  // A zero day's open and no move from the read: nothing is on its way, so neither line holds a slot.
  const day = fixtureCoinMarket().windows["24h"];
  const flat = render(false, { windows: { ...fixtureCoinMarket().windows, "24h": { ...day, open_usd: "0", change_usd: null, change_bps: null } } });
  assert.doesNotMatch(chartFoot(flat), /priceChange/);
  assert.doesNotMatch(flat, /<span>Market cap<\/span><strong>(?:—|<span[^>]*>00\.0K<\/span>)<\/strong><span class="priceChange"/);
  assert.match(flat, /<span>Market cap<\/span>/);
});

test("while the dollar rate is read, a sale shows its known move beside the waiting cap, as a bonding page does", async (t) => {
  const { publishChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
  // The rate read never answers in this test.
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const client = createTestQueryClient();
  const detail = fixtureDetail("kstl", { asSui: true });
  const sale = { ...detail.presale, price_usd: null };
  const quote = { type: sale.quote_type, symbol: "SUI", decimals: 9 };
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1", as_of_ms: FIXTURE_NOW };
  client.setQueryData([...queryKeys.home.all, "market", sale.sale_token], fixtureCoinMarket({ quote, pool, price_usd: null, price_as_of_ms: null }));
  const poolKey = `cetus:${pool.id}`;
  publishChartPrice(poolKey, {
    poolKey, cursor: null, price: "1",
    provenance: { source: "blast-infra", network: null, deployment: null, checkpoint: 2, timestampMs: FIXTURE_NOW + 1, observedAt: FIXTURE_NOW + 1, lagMs: 0 },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    publishChartPrice(poolKey, null);
    client.clear();
  });
  await act(async () => root.render(withQueryClient(client, <SaleMarket nowMs={FIXTURE_NOW} sale={sale} terms={detail.terms} />)));
  const headline = container.querySelector('[class*="marketPrice"]')!;
  assert.equal(headline.querySelector("span")?.textContent, "Market cap");
  assert.equal(headline.querySelector("strong")?.textContent, "00.0K");
  const move = headline.querySelector('[class*="priceChange"]');
  assert.match(move?.textContent ?? "", /^\+3\.42% 24h$/);
  assert.equal(move?.getAttribute("data-held"), null);
  const foot = container.querySelector("[data-chart-foot] [class*='priceChange']");
  assert.match(foot?.textContent ?? "", /^\+3\.42% 24h$/);
  assert.equal(foot?.getAttribute("data-held"), null);
});
