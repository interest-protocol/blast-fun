import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { AppHome, AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import type { DesktopListContext } from "./desktop/DesktopHomeLists.tsx";
import type { BuyModeFaceHandle } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import type { QuickBuyTap } from "./use-quick-buy.ts";
import type { ComponentProps, ReactNode } from "react";

const { document } = installTestDom();
Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { notifyManager } = await import("@tanstack/react-query");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { MarketStreamHub, coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { ShellPortfolioProvider } = await import("../shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("../shell-portfolio-context-model.ts");
const { APP_HOME_DEFAULT_PREFS, LAUNCHES_WINDOW } = await import("./app-home-model.ts");
const { useHomeController } = await import("./use-home-controller");
const { liveFigures } = await import("./app-home-model.ts");
const { LaunchesPanel, TrendingPanel } = await import("./desktop/DesktopHomeLists.tsx");
const { HOME_PAGE_DEFAULT } = await import("@blast/core/modules/social/contracts/home.ts");
const { shownRows } = await import("./desktop/desktop-home-model.ts");
const { trendingPageOptions } = await import("./use-trending-page.ts");
const { PhoneHome } = await import("./PhoneHome");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");

// TanStack tells a list about its answer on a later task; here `act` sees it.
notifyManager.setScheduler(queueMicrotask);

const NOW = 1_764_800_000_000;
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };

/** 200M coins in circulation, so $0.00002 each is a $4K market cap. The day opened 1.05% under the price. */
const coin = (symbol: string, price: number, at = NOW, lifecycle = "live") => ({
  presale_id: null, launch_id: `0x${symbol.charCodeAt(0)}`, coin_type: `0x${symbol.charCodeAt(0)}::c::${symbol}`, symbol, name: symbol, decimals: 9, icon_url: null,
  lifecycle, venue: "blast_curve", tradable: true, opened_ms: NOW - 60_000, launched_ms: NOW - 60_000, quote: { symbol: "SUI", type: "0x2::sui::SUI", decimals: 9 },
  curve: { lifecycle, progress_bps: 1_000, quote_remaining: "1" }, progress_bps: 1_000, price_usd: String(price), price_as_of_ms: at, market_cap_usd: String(price * 2e8),
  mobile_market: { market_cap_usd: String(price * 2e8), change_1h_bps: null }, change_24h_bps: 105, holders: 10, holders_as_of_ms: at, volume_usd: "10.00", spark: [[NOW - 12 * 3_600_000, String(price / 1.0105)], [NOW - 6 * 3_600_000, String(price)], [NOW - 2 * 3_600_000, String(price)]], links: {},
  live_inputs: { price_checkpoint: 1, circulating_supply: "200000000000000000", total_supply: "200000000000000000", baselines_until_ms: NOW + 600_000, open_1h_usd: null, open_24h_usd: String(price / 1.01055) },
  sale: null, top_holders: { holders: [], share_bps: null }, dex_volume: { usd: "10.00", usd_complete: true }, dex_swaps: null,
  activity: { window: "24h", scope: "pool", from_ms: NOW - 86_400_000, to_ms: NOW, bought: [], sold: [], committed: [], events: 7, buyers: 4, sellers: 3, backers: 0, claimers: 0, latest_ms: NOW - 130 * 60_000, preview: [] },
  last_trade_ms: NOW - 130 * 60_000,
}) as unknown as AppHomeCoin;
const asOf = { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 };
const noop = () => {};
const HISTORY = { seen: new Map(), receipts: new Map() } as unknown as ComponentProps<typeof LaunchesPanel>["tradeHistory"];
const PERSONAL = {
  held: false, followed: false, members: null, readIds: new Set<string>(), clear: noop, key: "", notice: null, waiting: false, failed: false, filter: (lanes: unknown) => lanes,
} as unknown as ComponentProps<typeof LaunchesPanel>["personal"];

const PORTFOLIO = {} as ComponentProps<typeof LaunchesPanel>["portfolio"];

const HOLDINGS = { positions: new Set<string>(), positionOwner: null, positionPresales: new Map() } as unknown as ComponentProps<typeof TrendingPanel>["portfolio"];

type Tab = "launches" | "trending";
type Shown = Readonly<{ coins: readonly AppHomeCoin[]; tab: Tab; tap?: QuickBuyTap; view: "list" | "grid"; following?: boolean; nowMs?: number; buyMode?: string | null }>;

/** The desktop lists under a page that makes every figure, Sell and coin again on each update, as Home does. */
function Desktop({ coins, tab, tap = noop, view, following = false, nowMs = NOW, buyMode = null }: Shown) {
  const ctx: DesktopListContext = {
    home: useHomeController({ ...APP_HOME_DEFAULT_PREFS, view }, noop), balances: { sui: "9000000000", usdc: "0" }, buyMode, nowMs, tap, trading: true,
    quickSell: () => ({ held: true, onSell: () => {} }),
  };
  const shared = { ...ctx, onMore: noop, presses: 0, tradeHistory: HISTORY, view };
  if (tab === "trending") return <TrendingPanel {...shared} board={null} filter={{ ranges: {} }} live={false} onAll={noop} own={{ positions: false, following }} portfolio={HOLDINGS}
    bar={{ list: "trending", onList: noop, timeframe: "24h", onTimeframe: noop }} />;
  return <LaunchesPanel latest={null} {...shared} portfolio={PORTFOLIO} signIn={noop} streaming={false} board={{ new: coins.map((row) => ({ ...row })), graduating: [], graduated: [] }} figuresOf={(row) => liveFigures(row, { nowMs })}
    live={{ arrivals: { seq: 0, items: [] }, trails: new Map(), health: "live" } as unknown as ComponentProps<typeof LaunchesPanel>["live"]}
    paid={{ coins: [], until: new Map(), clockMs: NOW }} personal={PERSONAL} pops={new Map()}
    read={{ data: {}, isError: false, isPending: false } as unknown as ComponentProps<typeof LaunchesPanel>["read"]} staleLaneBoard={false} stats={new Map()} />;
}

function Phone({ tab, tap = noop, view, following = false }: Omit<Shown, "coins">) {
  const home = useHomeController({ ...APP_HOME_DEFAULT_PREFS, tab, trendingWindow: "24h", view, following }, noop);
  return <PhoneHome home={home} initial={null} initialAt={NOW} live={false} nowMs={NOW} tap={tap} trading unreadPosts={false} />;
}

/** React hands an element new props each time its component draws, changed or not. */
function drawnProps(element: Element): unknown {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  assert.ok(key, "React still keeps an element's props on it");
  return (element as unknown as Record<string, unknown>)[key];
}

function page(t: TestContext) {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(noop));
  t.mock.method(Date, "now", () => NOW);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  const rows = () => [...container.querySelectorAll("[data-list-row]")].map((row) => [row.getAttribute("data-list-row")!.split("::")[2]!, row.firstElementChild!] as const);
  const row = (symbol: string) => container.querySelector(`[data-list-row$="::${symbol}"]`)!;
  let last = new Map<string, unknown>();
  return {
    client,
    show: (children: ReactNode) => act(async () => root.render(withQueryClient(client, <AppRouterContext value={router as never}>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}>{children}</ShellPortfolioProvider></PresetPrefsProvider>
    </AppRouterContext>))),
    order: () => rows().map(([symbol]) => symbol),
    text: (symbol: string) => row(symbol).textContent ?? "",
    boosted: (symbol: string) => row(symbol).querySelector('button[aria-label^="Boosted"]') !== null,
    /** The class that rolls a changed digit in. */
    digits: (symbol: string) => row(symbol).querySelector(".rl")?.className,
    buy: (symbol: string) => act(async () => { row(symbol).querySelector<HTMLElement>('button[aria-label^="Quick buy"]')!.click(); }),
    /** The coins drawn since the last call. */
    drawn: () => {
      const now = new Map(rows().map(([symbol, element]) => [symbol, drawnProps(element)]));
      const changed = [...now].filter(([symbol, props]) => last.get(symbol) !== props).map(([symbol]) => symbol);
      last = now;
      return changed;
    },
  };
}

for (const [screen, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", "list"], ["phone", "grid"]] as const) {
  test(`${screen} Launches ${view}: an update draws only the coin whose numbers changed, and the coins keep moving to their places`, async (t) => {
    const { client, drawn, order, show, text } = page(t);
    const update = (coins: readonly AppHomeCoin[]) => {
      client.setQueryData(queryKeys.appHome(LAUNCHES_WINDOW), { window: LAUNCHES_WINDOW, clock_ms: NOW, columns: { new: coins, graduating: [], graduated: [] }, as_of: asOf } as unknown as AppHome);
      return show(screen === "desktop" ? <Desktop coins={coins} tab="launches" view={view} /> : <Phone tab="launches" view={view} />);
    };
    const [cat, dog, owl] = [coin("CAT", 0.000025), coin("DOG", 0.00002), coin("OWL", 0.000015)];
    await update([cat, dog, owl]);
    assert.deepEqual(drawn(), ["CAT", "DOG", "OWL"]);
    assert.match(text("DOG"), /\$4K/);
    const up = coin("DOG", 0.000045, NOW + 1_000);
    await update([cat, up, owl]);
    assert.match(text("DOG"), /\$9K/);
    assert.deepEqual(drawn(), ["DOG"]);
    await update([{ ...up, progress_bps: 1_500 }, cat, owl]);
    assert.deepEqual(order(), ["DOG", "CAT", "OWL"]);
  });
}

for (const [screen, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", "list"], ["phone", "grid"]] as const) {
  test(`${screen} Launches ${view}: the board's next read, with the same numbers and only newer times, draws nothing`, async (t) => {
    const { client, drawn, show, text } = page(t);
    const read = (coins: readonly AppHomeCoin[], at: number) => {
      client.setQueryData(queryKeys.appHome(LAUNCHES_WINDOW), { window: LAUNCHES_WINDOW, clock_ms: at, columns: { new: coins, graduating: [], graduated: [] }, as_of: { ...asOf, timestamp_ms: at } } as unknown as AppHome);
      return show(screen === "desktop" ? <Desktop coins={coins} nowMs={at} tab="launches" view={view} /> : <Phone tab="launches" view={view} />);
    };
    const later = (row: AppHomeCoin, at: number) => ({
      ...row, price_as_of_ms: at, holders_as_of_ms: at, activity: { ...row.activity, from_ms: at - 86_400_000, to_ms: at },
      live_inputs: { ...row.live_inputs, price_checkpoint: at, baselines_until_ms: at + 600_000 },
    }) as AppHomeCoin;
    const old = (symbol: string, price: number) => ({ ...coin(symbol, price), launched_ms: NOW - 3 * 3_600_000 });
    const [cat, dog, owl] = [old("CAT", 0.000025), old("DOG", 0.00002), old("OWL", 0.000015)];
    await read([cat, dog, owl], NOW);
    assert.deepEqual(drawn(), ["CAT", "DOG", "OWL"]);
    const next = NOW + 30_000;
    await read([later(cat, next), later(dog, next), later(owl, next)], next);
    assert.deepEqual(drawn(), []);
    await read([later(cat, next), { ...later(dog, next), holders: 11 }, later(owl, next)], next);
    assert.match(text("DOG"), /11/);
    assert.deepEqual(drawn(), ["DOG"]);
    if (screen === "desktop") {
      await read([cat, { ...dog, holders: 11 } as AppHomeCoin, owl], NOW + 3_600_000);
      assert.deepEqual(drawn(), ["CAT", "DOG", "OWL"], "an hour later every age reads 4h");
    }
  });
}

for (const [screen, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", "list"]] as const) {
  /** Trending with CAT, DOG and OWL. `prices` sends one message for all three, as the live site does. */
  const trending = async (t: TestContext, tap?: QuickBuyTap) => {
    const listeners: MarketStreamListener[] = [];
    t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
      listeners.push(listener);
      return { state: () => "live", ready: () => true, stop: noop };
    });
    const shown = page(t);
    const coins = [coin("CAT", 0.000025, NOW, "migrated"), coin("DOG", 0.00002, NOW, "migrated"), coin("OWL", 0.000015, NOW, "migrated")];
    const limit = screen === "desktop" ? shownRows("trending", 0) : HOME_PAGE_DEFAULT;
    shown.client.setQueryData(trendingPageOptions("24h", "trending", limit).queryKey, {
      coins, total: 3, page: 1, pages: 1, next_cursor: null, clock_ms: NOW, window: "24h", as_of: asOf,
    } as unknown as HomeCoinsPage);
    await shown.show(screen === "desktop" ? <Desktop coins={coins} tab="trending" tap={tap} view={view} /> : <Phone tab="trending" tap={tap} view={view} />);
    let sent = 1;
    const send = (frame: object) => act(async () => { sent += 1; listeners.forEach((listener) => listener.prices?.({ checkpoint: sent, prices: [], ...frame })); });
    const type = (index: number) => coinKey(coins[index]!.coin_type)!;
    return {
      ...shown,
      prices: (...prices: readonly [number, number, number]) => send({
        prices: prices.map((price, index) => ({ coin_type: type(index), usd_price: String(price), as_of_ms: NOW + sent * 1_000, fresh_until_ms: NOW + 600_000 })),
      }),
      dogHasNoPrice: () => send({ removed: [type(1)] }),
    };
  };

  test(`${screen} Trending ${view}: a price message for every coin draws only the one that moved`, async (t) => {
    const { drawn, dogHasNoPrice, prices, text } = await trending(t);
    assert.deepEqual(drawn(), ["CAT", "DOG", "OWL"]);
    assert.match(text("DOG"), /\$4K/);
    await prices(0.000025, 0.00002, 0.000015);
    await prices(0.000025, 0.00002, 0.000015);
    assert.deepEqual(drawn(), [], "only the time is newer");
    await prices(0.000025005, 0.000020004, 0.000015003);
    assert.deepEqual(drawn(), [], "0.02% is too small to write");
    await prices(0.000025005, 0.000045, 0.000015003);
    assert.match(text("DOG"), /\$9K/);
    assert.deepEqual(drawn(), ["DOG"]);
    await dogHasNoPrice();
    assert.doesNotMatch(text("DOG"), /\$9K/);
    assert.deepEqual(drawn(), ["DOG"]);
  });

  test(`${screen} Trending ${view}: moves too small to write add up, and each new figure rolls`, async (t) => {
    const { digits, drawn, prices, text } = await trending(t);
    drawn();
    let quiet = 0;
    // 0.03% at a time, 100 times: $4K to $4.1K, and 1% to 4.1% over the day's open.
    for (let step = 1; step <= 100; step += 1) {
      await prices(0.000025, 0.00002 * 1.0003 ** step, 0.000015);
      if (drawn().length === 0) quiet += 1;
    }
    assert.match(text("DOG"), /\$4\.1K/);
    assert.match(text("DOG"), /\+4\.1%/);
    assert.ok(quiet > 60, `${quiet} of 100 messages drew nothing`);
    await prices(0.000025, 0.000045, 0.000015);
    const first = digits("DOG");
    await prices(0.000025, 0.000045, 0.000015);
    await prices(0.000025, 0.000025, 0.000015);
    assert.match(text("DOG"), /\$5K/);
    assert.deepEqual(new Set([first, digits("DOG")]), new Set(["rl a", "rl b"]), "the same class twice would not play again");
  });

  test(`${screen} Trending ${view}: a Buy press is the same whatever the live price says`, async (t) => {
    const buys: unknown[] = [];
    const { buy, prices } = await trending(t, (pressed) => { buys.push(pressed); });
    await buy("DOG");
    await prices(0.000025, 0.000020004, 0.000015);
    await buy("DOG");
    await prices(0.000025, 0.000045, 0.000015);
    await buy("DOG");
    assert.equal(buys.length, 3);
    assert.deepEqual(buys[1], buys[0], "from a row kept as it was");
    assert.deepEqual(buys[2], buys[0], "from a row drawn again");
  });
}

test("desktop Trending list in Blast mode: an update draws only the coin whose numbers changed, and a press trades each coin as it is now", async (t) => {
  t.mock.method(MarketStreamHub.prototype, "subscribe", () => ({ state: () => "live", ready: () => true, stop: noop }));
  const { client, drawn, show, text } = page(t);
  const faces = new Map<string, BuyModeFaceHandle>();
  const register = (_: Element, face: BuyModeFaceHandle) => {
    const { symbol } = face.coin();
    faces.set(symbol, face);
    return () => { faces.delete(symbol); };
  };
  // Home keeps one `tap`; what it is handed is the coin as the last update left it.
  const bought: [string, unknown][] = [];
  const tap: QuickBuyTap = (buy, picked) => { bought.push([picked.symbol, buy.action.coin.decimals]); };
  const update = (coins: readonly AppHomeCoin[]) => {
    client.setQueryData(trendingPageOptions("24h", "trending", shownRows("trending", 0)).queryKey, {
      coins, total: coins.length, page: 1, pages: 1, next_cursor: null, clock_ms: NOW, window: "24h", as_of: asOf,
    } as unknown as HomeCoinsPage);
    return show(<BuyModeFaces value={register}><Desktop buyMode="0xme" coins={coins} tab="trending" tap={tap} view="list" /></BuyModeFaces>);
  };
  const [cat, dog] = [coin("CAT", 0.000025, NOW, "migrated"), coin("DOG", 0.00002, NOW, "migrated")];
  await update([cat, dog]);
  assert.deepEqual(drawn(), ["CAT", "DOG"]);
  assert.deepEqual([...faces.keys()].sort(), ["CAT", "DOG"]);
  await update([{ ...cat }, { ...dog }]);
  assert.deepEqual(drawn(), [], "the same numbers again");
  await act(async () => faces.get("CAT")!.coin().buy.send(0));
  await update([{ ...cat, decimals: 6 }, { ...dog }]);
  await act(async () => faces.get("CAT")!.coin().buy.send(0));
  assert.deepEqual(bought.map(([symbol]) => symbol), ["CAT", "CAT"]);
  assert.deepEqual(bought.map(([, decimals]) => decimals), [9, 6], "a press hands over the coin of the last update");
  drawn();
  await update([{ ...cat }, coin("DOG", 0.000045, NOW, "migrated")]);
  assert.match(text("DOG"), /\$9K/);
  assert.deepEqual(drawn(), ["DOG"]);
  assert.equal(faces.get("CAT")!.coin().buy.blocked, undefined);
  await update([{ ...cat, tradable: false } as AppHomeCoin, dog]);
  assert.equal(faces.get("CAT")!.coin().buy.blocked, "Can’t trade this coin here");
});

for (const [screen, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", "list"], ["phone", "grid"]] as const) {
  test(`${screen} Trending ${view}: the next read of the list, with the same coins in the same places, draws nothing`, async (t) => {
    t.mock.method(MarketStreamHub.prototype, "subscribe", () => ({ state: () => "live", ready: () => true, stop: noop }));
    const { boosted, client, drawn, show, text } = page(t);
    const read = (coins: readonly AppHomeCoin[], at: number) => {
      client.setQueryData(trendingPageOptions("24h", "trending", screen === "desktop" ? shownRows("trending", 0) : HOME_PAGE_DEFAULT).queryKey, {
        coins, total: coins.length, page: 1, pages: 1, next_cursor: null, clock_ms: at, window: "24h", as_of: { ...asOf, timestamp_ms: at },
      } as unknown as HomeCoinsPage);
      return show(screen === "desktop" ? <Desktop coins={coins} tab="trending" view={view} /> : <Phone tab="trending" view={view} />);
    };
    const [cat, dog] = [coin("CAT", 0.000025, NOW, "migrated"), coin("DOG", 0.00002, NOW, "migrated")];
    await read([cat, dog], NOW);
    assert.deepEqual(drawn(), ["CAT", "DOG"]);
    await read([{ ...cat }, { ...dog }], NOW + 1_000);
    assert.deepEqual(drawn(), []);
    await read([{ ...cat }, { ...dog, holders: 11 }], NOW + 2_000);
    assert.match(text("DOG"), /11/);
    assert.deepEqual(drawn(), ["DOG"]);
    // First place is always earned, so the mark goes to the second.
    await read([{ ...cat }, { ...dog, holders: 11, promoted_until_ms: NOW + 3_600_000 } as AppHomeCoin], NOW + 3_000);
    assert.ok(boosted("DOG"), "a place somebody just paid for");
    await read([{ ...cat }, { ...dog, holders: 11 }], NOW + 4_000);
    assert.ok(!boosted("DOG"));
  });
}

test("desktop Launches list in Blast mode: a press on a row kept as it was trades its coin as it is now", async (t) => {
  const { drawn, show } = page(t);
  const faces = new Map<string, BuyModeFaceHandle>();
  const register = (_: Element, face: BuyModeFaceHandle) => {
    faces.set(face.coin().symbol, face);
    return () => {};
  };
  const bought: unknown[] = [];
  const tap: QuickBuyTap = (buy) => { bought.push(buy.action.coin.decimals); };
  const update = (row: AppHomeCoin, nowMs: number) => show(<BuyModeFaces value={register}><Desktop buyMode="0xme" coins={[row]} nowMs={nowMs} tab="launches" tap={tap} view="list" /></BuyModeFaces>);
  const press = () => act(async () => faces.get("CAT")!.coin().buy.send(0));
  const cat = { ...coin("CAT", 0.000025), launched_ms: NOW - 3 * 3_600_000 } as AppHomeCoin;
  await update(cat, NOW);
  drawn();
  await update({ ...cat, price_as_of_ms: NOW + 1_000 }, NOW + 1_000);
  assert.deepEqual(drawn(), []);
  await press();
  await update({ ...cat, decimals: 6 }, NOW + 2_000);
  await press();
  assert.deepEqual(bought, [9, 6]);
});

for (const screen of ["desktop", "phone"] as const) {
  test(`${screen} Following: its notice and its Retry are two different things to React`, async (t) => {
    const errors: string[] = [];
    t.mock.method(console, "error", (...parts: unknown[]) => { errors.push(parts.join(" ")); });
    await page(t).show(<SocialViewerProvider signedIn sessionIdentity="first" callsign="viewer" getAccessToken={async () => "token"}>
      {screen === "desktop" ? <Desktop coins={[]} following tab="trending" view="list" /> : <Phone following tab="trending" view="list" />}
    </SocialViewerProvider>);
    assert.deepEqual(errors.filter((error) => error.includes("same key")), []);
  });
}
