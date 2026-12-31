import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import type { KnownChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { CURVE_POOL_KEY, VENUE_POOL_KEY } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import type { OpensRead } from "./use-coin-returns.ts";
import { rangeMove } from "../../../../test/fixtures/social/range-tiles.ts";

installTestDom();
const { act } = await import("react");
const { notifyManager } = await import("@tanstack/react-query");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
const { publishChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { PriceCurrencySelect } = await import("#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx");
const { CoinReturnStrip } = await import("#web/components/blast-ui/blocks/coin/CoinReturnStrip.tsx");
const { SaleMarket } = await import("#web/components/presale-pages/SaleMarket.tsx");
const { BondingCoinScreen } = await import("#web/components/social/bonding/BondingCoinScreen.tsx");
const { coinPageQuery, coinsByIdsQuery } = await import("#web/components/social/coin-home/home-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { fixtureCoinMarket, fixtureMarket } = await import("../../../../test/fixtures/presale-pages/market-fixtures.ts");
const { fixtureDetail } = await import("../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");
const { coinOpensQuery } = await import("./use-coin-returns.ts");

// The queries tell their readers at once, so each step below is done when it returns.
notifyManager.setScheduler((tell) => tell());

/** The page's own answer: its checkpoint, that of the price in it (`market`), and the day's opening and last price in dollars. `exact`: false where the answer has the day's move, but not the price it opened at. `hour`: the price its hour opened at. `ago`: how many seconds ago it was so. `none`: it has no opening price and no move. */
type PageRead = Readonly<{ open: string; price: string; market?: number; at?: number; exact?: false; hour?: string; ago?: number; none?: true; more?: object }>;
type Venue = Readonly<{
  coinType: string; poolKey: string; key: readonly unknown[];
  /** A dollar price as the pool says it, at a rate of $1. */
  raw: (usd: string) => string;
  answer: (checkpoint: number, read: PageRead) => unknown;
  /** A sale's page has Home's row of the coin beside its own market. */
  home?: Readonly<{ key: readonly unknown[]; answer: Venue["answer"] }>;
  screen: ReactNode;
}>;

const NEVER = () => new Promise<Response>(() => {});
const HOUR_MS = 3_600_000;
const asOf = (checkpoint: number, ago = 0) => ({ checkpoint, timestamp_ms: Date.now() - ago * 1_000, lag_ms: 0 });

/** Home's row of a coin in its answer. */
const homeAnswer = (coin: object): Venue["answer"] => (checkpoint, { open, price, market = checkpoint, at = Date.now() - 1_000, exact, hour, ago, none, more }) => ({
  missing: [], clock_ms: Date.now(), window: "24h", as_of: asOf(checkpoint, ago), pool_volumes: {},
  coins: [{ ...fixtureMarket(), ...coin, price_usd: price, price_as_of_ms: at, change_24h_bps: changeBps(price, open), live_inputs: {
    price_checkpoint: market, total_supply: null, circulating_supply: null, open_1h_usd: hour ?? null, open_24h_usd: exact === false || none ? null : open, baselines_until_ms: Date.now() + 60_000, open_24h_until_ms: Date.now() + 60_000,
  }, ...more }],
});

function coinVenue(kind: "live" | "migrated"): Venue {
  const page = { ...coinScreenFixture(kind), launchId: `day-tile-${kind}` };
  const coinType = page.coin.state === "available" ? page.coin.data.coinType : "";
  const slots = { activity: null, chart: <><PriceCurrencySelect /><CoinReturnStrip active="all" onRange={() => {}} /></>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  return {
    coinType, poolKey: kind === "live" ? CURVE_POOL_KEY : VENUE_POOL_KEY, key: coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey,
    raw: (usd) => String(Number(usd) * 1_000),
    answer: homeAnswer({ presale_id: null, coin_type: coinType }),
    screen: <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <LiveScreen enabled><BondingCoinScreen page={page} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} /></LiveScreen>
    </AppRouterContext>,
  };
}

/** `launched`: when it began to trade. */
function saleVenue(launched?: number): Venue {
  const { presale: fixture, terms } = fixtureDetail("kstl");
  const presale = launched === undefined ? fixture : { ...fixture, launched_ms: launched };
  const pool = { id: `0x${"9".repeat(64)}`, venue: "cetus", coin_atoms: "1", quote_atoms: "1" };
  const base = fixtureCoinMarket();
  return {
    coinType: base.coin_type, poolKey: `${pool.venue}:${pool.id}`, key: [...queryKeys.home.all, "market", presale.sale_token], raw: (usd) => usd,
    home: { key: coinPageQuery({ coinType: presale.sale_token, presaleId: presale.presale_id }).queryKey, answer: homeAnswer({}) },
    answer: (checkpoint, { open, price, at = Date.now() - 1_000, exact, hour, ago = 0, none }) => ({
      ...base, quote: { ...base.quote, type: SUI_COIN_TYPE, symbol: "SUI", decimals: base.decimals }, as_of: asOf(checkpoint, ago), price_usd: price,
      pool: { ...pool, as_of_ms: at, price }, windows: { ...base.windows, "1h": { ...base.windows["1h"], from_ms: Date.now() - ago * 1_000 - HOUR_MS, open_usd: hour ?? null, change_bps: changeBps(price, hour ?? null) },
        "24h": { ...base.windows["24h"], from_ms: Date.now() - ago * 1_000 - 24 * HOUR_MS, to_ms: Date.now() - ago * 1_000, open_usd: exact === false || none ? null : open, change_bps: none ? null : changeBps(price, open), change_usd: none ? null : "0" } },
    }),
    screen: <LiveScreen enabled><SaleMarket nowMs={Date.now()} sale={presale} terms={terms}
      header={{ coin: { key: "coin", iconUrl: null, symbol: "COIN" }, identity: null, meta: { addresses: null, chips: null } } as never} /></LiveScreen>,
  };
}

/** One page with its own answer, the tiles' read, the chart's price and the quote coin's rate, each set by hand. `first`: false where that rate is still to come. */
async function mount(t: TestContext, venue: Venue, first: "1" | false = "1") {
  const listeners: MarketStreamListener[] = [];
  const socket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  t.mock.method(MarketStreamHub.prototype, "observe", () => () => {});
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  t.mock.method(globalThis, "fetch", NEVER);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const opensKey = coinOpensQuery(venue.coinType).queryKey;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    publishChartPrice(venue.poolKey, null);
    client.clear();
    if (socket) Object.defineProperty(globalThis, "WebSocket", socket);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  const step = (change: () => void) => act(async () => change());
  const tell = (each: (listener: MarketStreamListener) => void) => step(() => listeners.forEach(each));
  const quote = quotePriceType(SUI_COIN_TYPE);
  const state = (key: readonly unknown[], next: object) => client.getQueryCache().find({ queryKey: key, exact: true })?.setState(next);
  const control = {
    page: (checkpoint: number, read: PageRead) => step(() => void client.setQueryData(venue.key, venue.answer(checkpoint, read))),
    /** Home's row on a sale's page. */
    home: (checkpoint: number, read: PageRead) => step(() => void client.setQueryData(venue.home!.key, venue.home!.answer(checkpoint, read))),
    /** The tiles' own read. `opens`: what came as the day's opening price, "without" where none of them came, "none" where it says there was none a day ago. `hours`: the price its hour and its six hours opened at. */
    tiles: (checkpoint: number, price: string | null, open: string | null, opens: "with" | "without" | "none" = "with", { hours = price, ago = 0 }: { hours?: string | null; ago?: number } = {}) => step(() => void client.setQueryData<OpensRead>(opensKey, {
      clockMs: Date.now() - ago * 1_000, asOf: asOf(checkpoint, ago), price: price === null ? null : {
        presale_id: null, coin_type: venue.coinType, tier: "5m", from_ms: 0, points: [], price_usd: price, price_as_of_ms: Date.now() - 1_000,
        price_24h_usd: open, change_24h_bps: changeBps(price, open), day_open_usd: null, day_open_ms: null,
        ...(opens !== "without" && { opens: { "1h": hours, "6h": hours, "24h": opens === "none" ? null : open, "7d": open, "30d": open } }),
      },
    })),
    fail: (source: "page" | "home" | "tiles") => step(() => state(source === "tiles" ? opensKey : source === "home" ? venue.home!.key : venue.key, { status: "error", error: new Error("It is down"), errorUpdatedAt: Date.now(), fetchStatus: "idle" })),
    tilesFail: () => step(() => state(opensKey, { status: "error", error: new Error("The prices are down"), errorUpdatedAt: Date.now(), fetchStatus: "idle" })),
    chart: (checkpoint: number | null, usd: string, more: Partial<KnownChartPrice> & { at?: number } = {}) => {
      const { at = Date.now(), ...rest } = more;
      return step(() => publishChartPrice(venue.poolKey, {
        poolKey: venue.poolKey, cursor: null, price: venue.raw(usd), ...rest,
        provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint, timestampMs: at, observedAt: at, lagMs: 0 },
      }));
    },
    noChart: () => step(() => publishChartPrice(venue.poolKey, null)),
    rate: (usd: string) => tell((listener) => listener.prices?.({ checkpoint: 1, checkpoint_ms: Date.now(), prices: [{ coin_type: quote, usd_price: usd, as_of_ms: Date.now() }] })),
    rateLate: () => tell((listener) => listener.prices?.({ checkpoint: 1, checkpoint_ms: Date.now(), prices: [], lapsed: [quote] })),
    rateGone: () => tell((listener) => listener.prices?.({ checkpoint: 1, checkpoint_ms: Date.now(), prices: [], removed: [quote] })),
    frame: (checkpoint: number, bps: number, usd: string, seconds = 150) => tell((listener) => {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: venue.coinType, pool_key: venue.poolKey, checkpoint, timestamp_ms: Date.now() - seconds * 1_000, cursor: `${checkpoint}:0:0:0`, provenance: {}, price: venue.raw(usd),
        quote_usd: { price: "100000000", expo: -8, publish_time: Math.floor(Date.now() / 1_000), age_ms: 0 }, market: { change_24h_bps: String(bps) },
        windows: Object.fromEntries(["5m", "1h", "6h", "24h"].map((window) => [window, { change_bps: String(bps) }])) });
    }),
    pick: (currency: "usd" | "quote") => step(() => {
      const select = container.querySelector<HTMLSelectElement>('select[aria-label="Price currency"]')!;
      select.value = currency;
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    }),
    /** Whether the header writes `amount` as the price. */
    prices: (amount: string) => container.querySelector("[data-cap-price]")!.textContent!.includes(amount),
    /** One answer alone gets old. */
    age: (source: "page" | "home" | "tiles", seconds: number) => step(() => state(source === "tiles" ? opensKey : source === "home" ? venue.home!.key : venue.key, { dataUpdatedAt: Date.now() - seconds * 1_000 })),
    aged: (seconds: number) => step(() => { for (const key of [venue.key, opensKey]) state(key, { dataUpdatedAt: Date.now() - seconds * 1_000 }); }),
    /** The header's day, or null without one. */
    header: () => /[+−]?[\d.]+%/.exec(container.querySelector('[class*="priceChange"]:not([data-held])')?.textContent ?? "")?.[0] ?? null,
    /** The hour or six hours that the 1D tile names too, or null where it leaves them out. */
    tile: (window: "1h" | "6h") => new RegExp(`· ${window} ([+−]?[\\d.]+%)`).exec(container.querySelector('[data-return-window="24h"]')?.getAttribute("aria-label") ?? "")?.[1] ?? null,
    hasTile: () => container.querySelector('[data-return-window="24h"]') !== null,
    /** The 1D tile's figure, or null without one. */
    day: () => /[+−]?[\d.]+%/.exec(rangeMove(container)?.replace(/^1D/, "") ?? "")?.[0] ?? null,
  };
  await control.page(1, { open: "1", price: "1" });
  await step(() => root.render(<QueryProvider client={client}>{venue.screen}</QueryProvider>));
  if (first) await control.rate(first);
  return control;
}

const COINS = [["a live coin", () => coinVenue("live")], ["a graduated coin", () => coinVenue("migrated")]] as const;
const PAGES = [...COINS, ["a graduated sale", () => saleVenue()]] as const;
const TEN = { open: "0.95", price: "1.045" };
/** Each page keeps its header's day for two minutes. These are the 1D tile's after that, for as long as either answer serves. */
const PAST_HEADER = 150;

for (const [name, venue] of PAGES) {
  // This fails if a chart price from before the page's answer makes that answer older than the tiles' read.
  test(`${name} keeps its newer answer's day beside a chart that is older than it`, async (t) => {
    const { page, tiles, chart, aged, day } = await mount(t, venue());
    const at = Date.now() - 1_000;
    await tiles(110, "1.045", "1.10");
    await page(115, { ...TEN, at });
    await chart(105, "1.045", { at });
    await aged(PAST_HEADER);
    assert.equal(day(), "+10%");
    await chart(115, "1.10", { at, cursor: "115:0:0:0" });
    assert.equal(day(), "+15.7%", "its opening price, at the price on screen");
  });

  // This fails if the page's older day comes back when the tiles' newer read ends, with nothing new on the page.
  test(`${name} shows no older day once the tiles' newer read fails`, async (t) => {
    const { page, tiles, tilesFail, chart, aged, day } = await mount(t, venue());
    await page(100, TEN);
    await tiles(110, "1.045", "1.10");
    await chart(120, "1.045");
    await aged(PAST_HEADER);
    assert.equal(day(), "−5.00%");
    await tilesFail();
    assert.equal(day(), null);
    await tiles(130, "1.02", "1");
    assert.equal(day(), "+4.50%", "the new opening price, at the price on screen");
  });

  // This fails if the page's older day comes back while the price or its dollar rate is not confirmed, or a day stands beside a price that has no dollars.
  test(`${name} keeps the tiles' newer day while the price or its rate waits for proof`, async (t) => {
    const { page, tiles, chart, rate, rateLate, rateGone, aged, day } = await mount(t, venue());
    await page(100, TEN);
    await tiles(110, "1.045", "1.10");
    await chart(120, "1.045");
    await aged(PAST_HEADER);
    for (const [step, change, figure = "−5.00%"] of [
      ["confirmed", () => chart(120, "1.045")], ["marked", () => chart(120, "1.045", { behindFence: true })], ["confirmed again", () => chart(120, "1.045")],
      ["a late rate", rateLate], ["a rate again", () => rate("1")], ["no rate", rateGone, null], ["a rate once more", () => rate("1")],
    ] as const) {
      await change();
      assert.equal(day(), figure, step);
    }
    await page(115, TEN);
    await chart(120, "1.045", { behindFence: true });
    await aged(PAST_HEADER);
    assert.equal(day(), "+10%", "a newer answer of the page needs no confirmed price");
  });

  // This fails if the newer of the two answers does not lead once the header's time is over, or either outlives its four minutes.
  test(`${name} gives the tile its header's day, then the newer answer's`, async (t) => {
    const { page, tiles, aged, day } = await mount(t, venue());
    await page(100, TEN);
    await aged(PAST_HEADER);
    assert.equal(day(), "+10%", "the page's, before any read of the tiles");
    await tiles(110, "1.045", "1.10");
    await aged(90);
    assert.equal(day(), "−5.00%", "the newer answer's at once");
    await aged(PAST_HEADER);
    assert.equal(day(), "−5.00%");
    await tiles(100, "1.045", "1.10");
    await page(110, TEN);
    for (const [seconds, figure] of [[PAST_HEADER, "+10%"], [230, "+10%"], [250, null]] as const) {
      await aged(seconds);
      assert.equal(day(), figure, `after ${seconds} s`);
    }
    await page(110, { open: "1", price: "1" });
    await aged(PAST_HEADER);
    assert.equal(day(), "0.00%", "no move is a day's move too");
  });

  // This fails if a read that came without its opening prices hides the day, or one that says there is none brings an older day back.
  test(`${name} measures the day from a read without opening prices, and shows none that a newer read denies`, async (t) => {
    const { page, tiles, chart, noChart, aged, day, hasTile } = await mount(t, venue());
    await page(100, TEN);
    await tiles(110, "0.95", "1", "without");
    await aged(PAST_HEADER);
    assert.equal(day(), "−5.00%");
    await chart(120, "1.05");
    assert.equal(day(), "+5.00%");
    await noChart();
    // It says there was no price a day ago, whatever else came with it: the shortcut still works without a return.
    await tiles(110, "0.95", "1", "none");
    await aged(PAST_HEADER);
    assert.equal(day(), null, "an opening price that never was");
    assert.equal(hasTile(), true);
    for (const [step, read] of [
      ["no opening price", () => tiles(110, "0.95", null)], ["none in either place", () => tiles(110, "0.95", null, "without")], ["no price at all", () => tiles(110, null, null)],
    ] as const) {
      await read();
      await aged(PAST_HEADER);
      assert.equal(day(), null, step);
    }
  });

  // This fails if a day in dollars stands beside a price that cannot be told in them, or a chart price that names no checkpoint makes the page's old answer the newer.
  test(`${name} has no day beside a price without a rate, and the tiles' newer one beside a price without a checkpoint`, async (t) => {
    const { page, tiles, chart, rate, rateGone, aged, day } = await mount(t, venue());
    await rateGone();
    await page(100, TEN);
    await tiles(110, "0.95", "1");
    await chart(120, "1.045");
    await aged(PAST_HEADER);
    assert.equal(day(), null);
    await rate("1");
    await chart(null, "1.045");
    assert.equal(day(), "−5.00%", "such a price is not on screen");
  });

  // Reviewed at eeb7f45fd: with the coin at one price in SUI, $0.99 stood beside +1%. This fails if the header's day is of another dollar rate than its price.
  for (const exact of [undefined, false] as const) test(`${name}'s day follows SUI both ways while the coin's price in SUI stays, ${exact === false ? "without" : "from"} its exact opening price`, async (t) => {
    const { page, chart, rate, rateLate, day, header } = await mount(t, venue());
    await page(100, { open: "1", price: "1.01", exact });
    await chart(100, "1.01");
    const shows = (figure: string, step: string) => { assert.equal(day(), figure, step); assert.equal(header(), figure, step); };
    shows("+1.00%", "at the read's rate");
    await chart(101, "1.01", { cursor: "101:0:0:0" });
    await rate("0.98");
    shows("−1.02%", "SUI fell");
    await rate("1.02");
    shows("+3.02%", "SUI rose");
    await rate("0.98");
    await rateLate();
    shows("−1.02%", "the last rate, which is late");
  });

  // Reviewed at 68ae7b459: until the header's time was over, an older opening price stood in the header and its tile, −6.36% where the newest one says +3.00%.
  for (const [newest, bring] of [
    ["a stream frame", ({ frame }) => frame(110, 200, "1.02", 1)], ["the tiles' own read", ({ tiles }) => tiles(110, "1.02", "1")],
  ] as readonly (readonly [string, (control: Awaited<ReturnType<typeof mount>>) => Promise<void>])[]) test(`${name}'s header and tile measure from the newest opening price at once, while SUI moves: ${newest}`, async (t) => {
    const control = await mount(t, venue());
    const { page, tiles, tilesFail, chart, rate, day, header } = control;
    const shows = (figure: string | null, step: string) => assert.deepEqual([header(), day()], [figure, figure], step);
    await page(100, { open: "1.10", price: "1.045" });
    await tiles(99, "1.045", "1.10");
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    shows("−6.36%", "nothing newer yet");
    await bring(control);
    for (const [usd, figure] of [["1", "+3.00%"], ["0.95", "−2.15%"], ["1.05", "+8.15%"], ["1", "+3.00%"]] as const) {
      await rate(usd);
      shows(figure, `SUI at ${usd}`);
    }
    if (newest === "a stream frame") return;
    await tilesFail();
    shows(null, "that read is down, and the page's opening price is still the older one");
    await page(120, { open: "1", price: "1.03" });
    shows("+3.00%", "the page's next answer");
  });

  // Reviewed at 9245688a6: with the newest answer unable to say a move, the older one's came back. This fails if it does for any period, whichever answer is the older.
  for (const [newest, older] of [["the tiles' read", "page"], ["the page's answer", "tiles"]] as const) test(`${name} keeps ${newest} as the newest while a price from just before its period waits for proof`, async (t) => {
    const { page, tiles, chart, rate, day, header, tile } = await mount(t, venue());
    const OLD = { ago: 60 };
    // The periods of the two began a minute apart, and the price on screen is of between them.
    if (older === "page") {
      await page(100, { open: "1.10", price: "1.045", hour: "1.10", ...OLD });
      await tiles(110, "1.02", "1", "with", { hours: "1" });
    } else {
      await tiles(100, "1.045", "1.10", "with", { hours: "1.10", ...OLD });
      await page(110, { open: "1", price: "1.02", hour: "1" });
    }
    const waits = (hours: number) => chart(90, "1.03", { behindFence: true, at: Date.now() - hours * HOUR_MS - 30_000 });
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    assert.deepEqual([header(), day(), tile("1h")], ["+3.00%", "+3.00%", "+3.00%"], "a price of now");
    await waits(1);
    assert.deepEqual([header(), day(), tile("1h")], ["+3.00%", "+3.00%", null], "from before the newest hour");
    await waits(24);
    for (const usd of ["1", "0.95", "1"]) {
      await rate(usd);
      assert.deepEqual([header(), day(), tile("1h")], [null, null, null], `from before the newest day, SUI at ${usd}`);
    }
  });

  // Reviewed at 9245688a6. This fails if a refresh that failed brings the older hour or six hours back.
  test(`${name} shows no older hour or six hours once the tiles' newer read fails`, async (t) => {
    const { page, frame, tiles, tilesFail, chart, tile } = await mount(t, venue());
    await page(100, { open: "1.10", price: "1.045", hour: "1.10" });
    await frame(101, -500, "1.045", 60);
    await tiles(110, "1.02", "1", "with", { hours: "1" });
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    assert.deepEqual([tile("1h"), tile("6h")], ["+3.00%", "+3.00%"]);
    await chart(90, "1.03", { behindFence: true, at: Date.now() - 6 * HOUR_MS - 30_000 });
    assert.equal(tile("6h"), null, "a price from between the two six hours");
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    await tilesFail();
    assert.deepEqual([tile("1h"), tile("6h")], [null, null]);
    await frame(130, 200, "1.02", 1);
    assert.deepEqual([tile("1h"), tile("6h")], ["+3.00%", "+3.00%"], "the next frame");
  });

  // This fails if an older opening price comes back where the newest one leaves open whether the price rose: from about $0.9999 to $1.0002, where Home's says +11.1%.
  test(`${name}'s header and tile have no day where the newest frame leaves its sign open`, async (t) => {
    const { page, tiles, chart, frame, day, header } = await mount(t, venue());
    await page(100, { open: "0.90", price: "1" });
    await tiles(99, "1", "0.90");
    await frame(110, -7_000, "0.30004", 1);
    await chart(120, "1.00006", { cursor: "120:0:0:0" });
    assert.deepEqual([header(), day()], [null, null]);
  });

  // Reviewed at 68ae7b459: with SUI chosen before the first dollar rate, the price was there in SUI, and the server's +2.00% beside it.
  test(`${name} has no move beside a price in SUI while its first dollar rate is read`, async (t) => {
    const { page, tiles, chart, frame, rate, pick, prices, day, header } = await mount(t, venue(), false);
    await page(100, { open: "1", price: "1.02" });
    await tiles(99, "1.02", "1");
    await frame(110, 200, "1.02", 1);
    await chart(120, "0.50");
    assert.equal(prices("0.5"), false, "the dollar view waits");
    assert.equal(day(), "+2.00%", "the server's own, with no price on screen");
    await pick("quote");
    assert.equal(prices("0.5"), true, "the price in SUI");
    assert.deepEqual([header(), day()], [null, null]);
    await rate("1");
    assert.deepEqual([header(), day()], ["−50.00%", "−50%"]);
    await pick("usd");
    assert.deepEqual([header(), day()], ["−50.00%", "−50%"]);
  });

  // This fails if two moves at one price are not told apart by the age of their opening prices.
  test(`${name} takes the newer opening price where both measure the same trade`, async (t) => {
    const { page, tiles, chart, noChart, aged, day } = await mount(t, venue());
    const read = { open: "0.399", price: "0.4127" };
    await tiles(4, "0.4", "0.532");
    for (const [checkpoint, figure] of [[1, "+50%"], [5, "+100%"], [4, "+100%"]] as const) {
      await page(checkpoint, read);
      await chart(7, "0.798");
      await aged(PAST_HEADER);
      assert.equal(day(), figure, `the page's answer of ${checkpoint} beside the tiles' of 4`);
    }
    await page(5, read);
    await noChart();
    assert.equal(day(), "+3.43%", "the page's own move once the price ends");
  });
}

// The whole table of `periodMove`, on the page: the state of the newest answer, of the one before it, and what shows. This fails if any
// pair of them shows another figure than the newest answer's, or the older one's where the newest may not be counted for it.
type Source = "page" | "home" | "tiles";
const STATES = ["good", "failed", "too old", "from before its period", "no opening price"] as const;
type State = (typeof STATES)[number];
const NEWEST = { open: "1", price: "1.02" }, BEFORE = { open: "1.10", price: "1.045" };
const PAIRS: readonly (readonly [Source, Source])[] = [["tiles", "page"], ["page", "tiles"]];

const WAITS: State = "from before its period";
// Only the tiles' read ends with a failed refresh. The page's own answers go on until they are too old.
const counted = (source: Source, state: State) => state === "good" || (state === "failed" && source !== "tiles");

type Pair = Readonly<{ sources: readonly [Source, Source]; states: readonly [State, State] }>;
/** What shows for the newest answer and the one before it. `young`: the coin is younger than the period. */
function shownOf({ sources, states }: Pair, young: boolean): string | null {
  if (counted(sources[0], states[0])) return "+3.00%";
  return states[0] === "no opening price" && young && counted(sources[1], states[1]) ? "−6.36%" : null;
}

/** `at`: which of the two it is. */
async function put(control: Awaited<ReturnType<typeof mount>>, { sources, states }: Pair, at: 0 | 1, launched: number) {
  const [source, state, checkpoint, { open, price }] = [sources[at], states[at], at === 0 ? 110 : 100, at === 0 ? NEWEST : BEFORE];
  const known = state !== "no opening price";
  // The two periods begin a minute apart, with the price on screen of in between.
  const ago = states.includes(WAITS) && state !== WAITS ? 60 : 0;
  if (source === "tiles") await control.tiles(checkpoint, price, open, known ? "with" : "none", { hours: known ? open : null, ago });
  else await control[source](checkpoint, known ? { open, price, hour: open, ago, more: { launched_ms: launched } }
    : { open, price, ago, none: true, more: { launched_ms: launched, change_24h_bps: null, mobile_market: { market_cap_usd: null, change_1h_bps: null } } });
  if (state === "failed") await control.fail(source);
  if (state === "too old") await control.age(source, 250);
}

/** The header says a young coin's move since its launch, which is no day: its tile leaves it out where the tiles' read says so, or none came. */
function leavesDayOut({ sources, states }: Pair): boolean {
  const tiles = sources.indexOf("tiles");
  return tiles < 0 || states[tiles] === "no opening price";
}

function checkPair(control: Awaited<ReturnType<typeof mount>>, pair: Pair, young: boolean) {
  const step = pair.states.join(", then ");
  const figure = shownOf(pair, young);
  assert.equal(control.day(), young && leavesDayOut(pair) ? null : figure, step);
  const page = pair.sources[0] === "tiles" ? 1 : 0;
  if (counted(pair.sources[page], pair.states[page])) assert.equal(control.header(), figure, `${step}: the header`);
  else assert.ok([null, figure].includes(control.header()), `${step}: the header has no other figure, not ${control.header()}`);
  // Neither coin is younger than an hour, and a price from before the day is from before the hour.
  assert.equal(control.tile("1h"), pair.states.includes(WAITS) ? null : shownOf(pair, false), `${step}: the hour`);
}

for (const young of [false, true]) for (const [name, venueOf, pairs] of [...COINS.map(([coin, venue]) => [coin, venue, PAIRS] as const),
  ["a graduated sale", saleVenue, [...PAIRS, ["home", "page"], ["page", "home"]] as typeof PAIRS] as const]) for (const sources of pairs) {
  test(`${name} ${young ? "launched five hours ago" : "older than a day"} shows what the newest answer says, whatever the one before says: ${sources.join(" before ")}`, async (t) => {
    const launched = Date.now() - (young ? 5 : 500) * HOUR_MS;
    const control = await mount(t, venueOf(launched));
    // A young coin differs only where the newest answer has no opening price. `day-move.test.ts` has the rest.
    for (const newest of young ? ["no opening price", "too old"] as const : STATES) for (const before of STATES) {
      const pair: Pair = { sources, states: [newest, before] };
      await put(control, pair, 1, launched);
      await put(control, pair, 0, launched);
      await (pair.states.includes(WAITS) ? control.chart(90, "1.03", { behindFence: true, at: Date.now() - 24 * HOUR_MS - 30_000 }) : control.chart(120, "1.03", { cursor: "120:0:0:0" }));
      checkPair(control, pair, young);
    }
  });
}

for (const [name, venue] of PAGES) {
  // Reviewed at 456bd58ff: an answer of the tiles that came without its opening prices took the hour from +3.00% to −6.36%.
  test(`${name} keeps the tiles' opening prices through an answer without them, as long as they serve`, async (t) => {
    const { page, tiles, age, chart, day, header, tile } = await mount(t, venue());
    const shows = (figure: string | null, step: string) => assert.deepEqual([header(), day(), tile("1h"), tile("6h")], [figure, figure, figure, figure], step);
    await page(100, { ...BEFORE, hour: "1.10" });
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    await tiles(110, "1.02", "1", "with", { hours: "1", ago: 40 });
    shows("+3.00%", "with them");
    for (const checkpoint of [115, 116]) {
      await tiles(checkpoint, "1.02", null, "without");
      shows("+3.00%", `answer ${checkpoint} without them`);
    }
    await tiles(117, null, null);
    shows("+3.00%", "one without the coin");
    await chart(90, "1.03", { behindFence: true, at: Date.now() - HOUR_MS - 20_000 });
    assert.deepEqual([day(), tile("1h")], ["+3.00%", null], "a price from between the hours of the two answers");
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    await age("tiles", 180);
    shows("+3.00%", "220 s old");
    await age("tiles", 205);
    assert.deepEqual([day(), tile("1h")], [null, null], "245 s old, in an answer of 205 s");
    await tiles(118, "1.02", "1", "with", { hours: "1" });
    shows("+3.00%", "the next one that has them");
  });

  // Reviewed at 456bd58ff: a failed read of the tiles hid the page's good answer of the same checkpoint.
  test(`${name} shows the answer that has a move where two are of one checkpoint`, async (t) => {
    const { page, tiles, tilesFail, chart, frame, day, header, tile } = await mount(t, venue());
    await tiles(110, "1.02", "1", "with", { hours: "1" });
    await tilesFail();
    await page(110, { ...NEWEST, hour: "1" });
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    assert.deepEqual([header(), day(), tile("1h")], ["+3.00%", "+3.00%", "+3.00%"]);
    // Reviewed at 922fb0755: the page's answer without a move hid a frame of its checkpoint.
    await page(110, { ...NEWEST, none: true, more: { change_24h_bps: null } });
    assert.deepEqual([header(), day(), tile("1h")], [null, null, null], "neither has one");
    await frame(110, 200, "1.02", 1);
    assert.deepEqual([header(), day(), tile("1h")], ["+3.00%", "+3.00%", "+3.00%"], "a frame");
  });
}

for (const [name, venue] of PAGES) {
  // Reviewed at 922fb0755: the day went from −6.36% to +3.00% and back, as the second answer without opening prices forgot the first one's price a day before.
  test(`${name} keeps the newest price of a day before through two answers of the tiles without opening prices`, async (t) => {
    const { tiles, chart, day, tile } = await mount(t, venue());
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    for (const [step, read] of [["the first", () => tiles(100, "1.045", "1.10", "with", { hours: "1.10" })], ["a day's price alone", () => tiles(105, "1.02", "1", "without")], ["nothing", () => tiles(110, "1.02", null, "without")],
      ["nothing again", () => tiles(111, null, null)], ["an older answer that comes late", () => tiles(102, "1.045", "1.10", "with", { hours: "1.10" })]] as const) {
      await read();
      assert.deepEqual([day(), tile("1h")], [step === "the first" ? "−6.36%" : "+3.00%", "−6.36%"], step);
    }
  });

  // This fails if an older answer of the page's own that comes late brings its opening price back.
  test(`${name} keeps its newest opening price when an older answer comes late`, async (t) => {
    const { page, chart, frame, day, header, tile } = await mount(t, venue());
    const shows = (figure: string, step: string) => assert.deepEqual([header(), day(), tile("1h")], [figure, figure, figure], step);
    await chart(140, "1.03", { cursor: "140:0:0:0" });
    await page(110, { ...NEWEST, hour: "1" });
    shows("+3.00%", "the newest");
    await page(100, { ...BEFORE, hour: "1.10" });
    shows("+3.00%", "an older one after it");
    await frame(120, 500, "1.03", 1);
    shows("+5.00%", "a frame");
    await frame(115, -500, "1.03", 1);
    shows("+5.00%", "an older frame after it");
  });
}

for (const [name, venue] of PAGES) {
  // Reviewed at 36d3f80c4: with no price on screen yet, −5.00% stood where one answer said +3.00% and the other +5.56%.
  test(`${name} measures no older price from the newest opening price while its chart loads`, async (t) => {
    const { tiles, noChart, day, tile } = await mount(t, venue());
    await noChart();
    await tiles(110, "1.03", "1", "with", { hours: "1" });
    for (const [step, read] of [["the newest", () => {}], ["an older one after it", () => tiles(100, "0.95", "0.90", "with", { hours: "0.90", ago: 30 })], ["again", () => tiles(101, "0.95", null, "without", { ago: 20 })]] as const) {
      await read();
      assert.deepEqual([day(), tile("1h")], ["+3.00%", "+3.00%"], step);
    }
    await tiles(120, "0.95", "1", "with", { hours: "1" });
    assert.deepEqual([day(), tile("1h")], ["−5.00%", "−5.00%"], "a newer one");
  });
}

// Reviewed at 922fb0755: a listed coin's new hour took the checkpoint of its kept price, and the tiles' older hour led, −6.36% where the newest says +3.00%.
for (const [name, venue, source] of [["a graduated coin", () => coinVenue("migrated"), "page"], ["a graduated sale", () => saleVenue(), "home"]] as const) {
  test(`${name}'s hour is of its own answer where the price beside it is kept from an earlier one`, async (t) => {
    const { [source]: home, tiles, chart, day, header, tile } = await mount(t, venue());
    const listed = { lifecycle: "migrated" };
    const unread = { ...listed, price_usd: null, price_as_of_ms: null, change_24h_bps: null, mobile_market: { market_cap_usd: null, change_1h_bps: null } };
    await home(100, { ...NEWEST, hour: "1.20", ago: 60, more: listed });
    await tiles(105, "1.045", "1.10", "without", { ago: 30 });
    await tiles(106, "1.045", "1.10", "with", { hours: "1.10", ago: 30 });
    await home(110, { ...NEWEST, hour: "1", none: true, more: unread });
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    assert.deepEqual([tile("1h"), day(), header()], ["+3.00%", "−6.36%", "−6.36%"], "the hour of 110, and the tiles' day of 106 over Home's of 100");
    await home(115, { ...NEWEST, none: true, more: unread });
    assert.equal(tile("1h"), "+3.00%", "through an answer without it");
    await chart(90, "1.03", { behindFence: true, at: Date.now() - HOUR_MS - 10_000 });
    assert.equal(tile("1h"), null, "a price from before the newest hour");
  });
}

// Reviewed at 456bd58ff: $1.03 on screen and an exact opening price of $1 had no move where Home sent none of its own.
for (const [name, venue, source] of [...COINS.map(([coin, make]) => [coin, make, "page"] as const), ["a graduated sale", () => saleVenue(), "home"] as const]) {
  test(`${name}'s move is worked out from Home's exact opening price where Home sends no move`, async (t) => {
    const { [source]: home, chart, day, header, tile } = await mount(t, venue());
    await home(110, { ...NEWEST, hour: "1", more: { price_usd: null, change_24h_bps: null, mobile_market: { market_cap_usd: null, change_1h_bps: null } } });
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    assert.deepEqual([header(), day(), tile("1h")], ["+3.00%", "+3.00%", "+3.00%"]);
  });
}

// Reviewed at 9245688a6: the page read Home's opening prices and left them out, −6.36% where they say +3.00%. This fails if Home's hour or day does not count among the sale's own.
test("a graduated sale measures its day and hour from Home's opening prices where they are the newest", async (t) => {
  const { page, home, tiles, tilesFail, chart, rate, aged, day, header, tile } = await mount(t, saleVenue());
  const shows = (figure: string | null, step: string) => assert.deepEqual([header(), day(), tile("1h")], [figure, figure, figure], step);
  const old = { open: "1.10", price: "1.045", hour: "1.10" };
  const fresh = { open: "1", price: "1.02", hour: "1" };
  await page(100, old);
  await tiles(99, "1.045", "1.10", "with", { hours: "1.10" });
  await chart(120, "1.03", { cursor: "120:0:0:0" });
  shows("−6.36%", "nothing newer yet");
  await home(110, fresh);
  for (const [usd, figure] of [["1", "+3.00%"], ["0.95", "−2.15%"], ["1", "+3.00%"]] as const) {
    await rate(usd);
    shows(figure, `SUI at ${usd}`);
  }
  await tilesFail();
  shows("+3.00%", "the tiles' older read is down");
  await home(110, { ...fresh, exact: false });
  shows("+3.00%", "Home's own move, taken to the price on screen");
  await home(110, { ...fresh, open: "0.5", hour: "0.5" });
  await page(115, old);
  shows("−6.36%", "the market's newer answer");
  await home(116, fresh);
  await aged(250);
  shows("+3.00%", "Home's next answer, once the market's is too old");
});

for (const [name, venue] of COINS) {
  // This fails if a frame counts as newer because its price was read again, or as measured at another pool's price.
  test(`${name}'s frame leads the tiles' older read only, whoever reads its price again`, async (t) => {
    const { page, tiles, chart, frame, aged, day } = await mount(t, venue());
    await page(90, { open: "1", price: "1" });
    await tiles(110, "1.045", "1.10");
    await aged(PAST_HEADER);
    await frame(100, 1_000, "1.045");
    await chart(120, "1.045");
    assert.equal(day(), "−5.00%");
    await frame(115, 1_000, "1.045");
    assert.equal(day(), "+10%");
    await chart(120, "1.045", { poolKey: "bluefin:0x2" });
    assert.equal(day(), "−5.00%", "another pool's equal price");
    await chart(121, "2.20", { poolKey: "bluefin:0x2" });
    assert.equal(day(), "+100%", "another pool's price does not move the frame");
  });

  // The same for a frame's own move: this is the one Blast's launches show.
  test(`${name}'s frame follows SUI both ways while the coin's price in SUI stays`, async (t) => {
    const { page, chart, frame, rate, rateLate, day, header } = await mount(t, venue());
    await page(1, { open: "0.5", price: "1", exact: false });
    await frame(100, 100, "1.01", 1);
    await chart(101, "1.01", { cursor: "101:0:0:0" });
    for (const [step, change, figure] of [["the frame's rate", () => rate("1"), "+1.00%"], ["SUI fell", () => rate("0.98"), "−1.02%"], ["a late rate", rateLate, "−1.02%"], ["SUI rose", () => rate("1.02"), "+3.02%"]] as const) {
      await change();
      assert.equal(day(), figure, step);
      assert.equal(header(), figure, step);
    }
  });

  // Reviewed at 470fd9b94: after a newer trade the tiles' older day came back, −6.36% where the newer opening price says +3.00%.
  test(`${name}'s day keeps the newest opening price after a newer trade, while SUI moves, and has none without a rate or from before the day`, async (t) => {
    const { page, tiles, chart, frame, rate, rateGone, aged, day } = await mount(t, venue());
    await page(1, { open: "0.5", price: "1", exact: false });
    await tiles(100, "1.045", "1.10");
    await frame(110, 200, "1.02");
    await aged(PAST_HEADER);
    await chart(120, "1.03", { cursor: "120:0:0:0" });
    for (const [usd, figure] of [["1", "+3.00%"], ["0.95", "−2.15%"], ["1.05", "+8.15%"]] as const) {
      await rate(usd);
      assert.equal(day(), figure, `SUI at ${usd}`);
    }
    const before = Date.now() - 86_400_000 - 200_000;
    await chart(120, "1.03", { behindFence: true, at: before });
    assert.equal(day(), null, "a price from before the day");
    await rate("0.95");
    assert.equal(day(), null, "and SUI moves");
    // The frame's own price, so that only the rate is missing.
    await chart(120, "1.02");
    assert.equal(day(), "−3.10%");
    await rateGone();
    assert.equal(day(), null, "no dollar rate");
    await rate("1.05");
    assert.equal(day(), "+7.10%");
  });

  // This fails if an older opening price than the frame's measures a newer trade, or a frame's move stays what it was at the frame's own price.
  test(`${name}'s frame before a newer trade gives way to the tiles only where their opening price is the newer`, async (t) => {
    const { page, tiles, chart, frame, aged, day } = await mount(t, venue());
    await page(1, { open: "1", price: "1" });
    await tiles(4, "0.4", "0.532");
    await aged(PAST_HEADER);
    for (const [checkpoint, figure] of [[2, "+50%"], [5, "+100%"], [7, "+100%"]] as const) {
      await frame(checkpoint, 0, "0.399");
      await chart(7, "0.798");
      assert.equal(day(), figure, `a frame of ${checkpoint}`);
    }
  });

  // This fails if Home's price, read after its page, makes its older opening price lead beside a price on screen: that would be +1.00%.
  test(`${name} measures an older price on screen from the read that came after Home's page`, async (t) => {
    const { page, tiles, chart, aged, day } = await mount(t, venue());
    const at = Date.now() - 1_000;
    await page(100, { open: "1", price: "0.90", market: 102, at });
    await tiles(101, "1.01", "1.10");
    await chart(101, "1.01", { at: at - 1_000 });
    await aged(PAST_HEADER);
    assert.equal(day(), "−8.18%");
  });

  // Reviewed at 922fb0755. This fails if a day takes the checkpoint of the coin's price, or of a later page that came without it.
  test(`${name}'s frame leads Home by the page Home's day came with, whatever checkpoint its price has`, async (t) => {
    const { page, tiles, frame, aged, day } = await mount(t, venue());
    const read = { open: "1", price: "0.90" };
    await tiles(99, "1.01", "1");
    await page(100, { ...read, market: 102 });
    await frame(101, 100, "1.01");
    await aged(PAST_HEADER);
    assert.equal(day(), "+1.00%");
    for (const market of [101, 102]) {
      await page(120, { ...read, market, more: { retainedMarketAsOf: Date.now() - 60_000, retainedMarketCheckpoint: 100 } });
      await aged(PAST_HEADER);
      assert.equal(day(), "+1.00%", `a kept price of ${market}`);
    }
  });

  // This fails if the tiles' newer read, which says that the coin had no price a day ago, takes a new launch's move out of its header.
  test(`${name} launched five hours ago keeps its move in the header beside a newer read of the tiles`, async (t) => {
    const { page, tiles, tilesFail, chart, header } = await mount(t, venue());
    const launched = Date.now() - 5 * HOUR_MS;
    await page(100, { ...TEN, more: { change_24h_from_ms: launched, launched_ms: launched } });
    await tiles(110, "1.045", null);
    await chart(120, "1.045");
    assert.equal(header(), "+10.00%");
    await tilesFail();
    assert.equal(header(), "+10.00%", "its refresh failed");
  });

  test(`${name}'s move since a launch five hours ago is no day`, async (t) => {
    const { page, tiles, aged, day } = await mount(t, venue());
    await page(110, { ...TEN, more: { change_24h_from_ms: Date.now() - 5 * 3_600_000 } });
    await tiles(100, "1.045", null);
    for (const seconds of [0, PAST_HEADER]) {
      await aged(seconds);
      assert.equal(day(), null);
    }
  });
}
