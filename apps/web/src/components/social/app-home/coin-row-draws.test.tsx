import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { AppHome, AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import type { DesktopListContext } from "./desktop/DesktopHomeLists.tsx";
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

// TanStack tells a list about its answer on a later task; here `act` sees it.
notifyManager.setScheduler(queueMicrotask);

const NOW = 1_764_800_000_000;
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };

/** 200M coins in circulation, so $0.00002 each is a $4K market cap. */
const coin = (symbol: string, price: number, at = NOW, lifecycle = "live") => ({
  presale_id: null, launch_id: `0x${symbol.charCodeAt(0)}`, coin_type: `0x${symbol.charCodeAt(0)}::c::${symbol}`, symbol, name: symbol, decimals: 9, icon_url: null,
  lifecycle, venue: "blast_curve", tradable: true, opened_ms: NOW - 60_000, launched_ms: NOW - 60_000, quote: { symbol: "SUI", type: "0x2::sui::SUI", decimals: 9 },
  curve: { lifecycle, progress_bps: 1_000, quote_remaining: "1" }, progress_bps: 1_000, price_usd: String(price), price_as_of_ms: at, market_cap_usd: String(price * 2e8),
  mobile_market: { market_cap_usd: String(price * 2e8), change_1h_bps: null }, change_24h_bps: 100, holders: 10, holders_as_of_ms: at, volume_usd: "10.00", spark: [], links: {},
  live_inputs: { price_checkpoint: 1, circulating_supply: "200000000000000000", total_supply: "200000000000000000", baselines_until_ms: NOW, open_1h_usd: null, open_24h_usd: null },
  sale: null, top_holders: { holders: [], share_bps: null }, dex_volume: { usd: "10.00", usd_complete: true }, dex_swaps: null,
  activity: { window: "24h", scope: "pool", from_ms: NOW - 86_400_000, to_ms: NOW, bought: [], sold: [], committed: [], events: 7 },
}) as unknown as AppHomeCoin;
const asOf = { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 };
const noop = () => {};
const HISTORY = { seen: new Map(), receipts: new Map() } as unknown as ComponentProps<typeof LaunchesPanel>["tradeHistory"];
const PERSONAL = {
  held: false, followed: false, members: null, readIds: new Set<string>(), clear: noop, key: "", notice: null, waiting: false, failed: false, filter: (lanes: unknown) => lanes,
} as unknown as ComponentProps<typeof LaunchesPanel>["personal"];

type Tab = "launches" | "trending";
type Shown = Readonly<{ coins: readonly AppHomeCoin[]; tab: Tab; view: "list" | "grid" }>;

/** The desktop lists under a page that makes every figure, Sell and coin again on each update, as Home does. */
function Desktop({ coins, tab, view }: Shown) {
  const ctx: DesktopListContext = {
    home: useHomeController({ ...APP_HOME_DEFAULT_PREFS, view }, noop), balances: { sui: "9000000000", usdc: "0" }, buyMode: null, nowMs: NOW, tap: noop, trading: true,
    quickSell: () => ({ held: true, onSell: () => {} }),
  };
  const shared = { ...ctx, onMore: noop, presses: 0, tradeHistory: HISTORY, view };
  if (tab === "trending") return <TrendingPanel {...shared} board={null} filter={{ ranges: {} }} following={false} live={false} myCoins={false} onAll={noop} onFollowing={noop} onMyCoins={noop} onWindow={noop} signedOut window="24h" />;
  return <LaunchesPanel {...shared} board={{ new: coins.map((row) => ({ ...row })), graduating: [], graduated: [] }} figuresOf={(row) => liveFigures(row, { nowMs: NOW })}
    live={{ arrivals: { seq: 0, items: [] }, trails: new Map(), health: "live" } as unknown as ComponentProps<typeof LaunchesPanel>["live"]}
    paid={{ coins: [], until: new Map(), clockMs: NOW }} personal={PERSONAL} pops={new Map()}
    read={{ data: {}, isError: false, isPending: false } as unknown as ComponentProps<typeof LaunchesPanel>["read"]} staleLaneBoard={false} stats={new Map()} />;
}

function Phone({ tab, view }: Omit<Shown, "coins">) {
  const home = useHomeController({ ...APP_HOME_DEFAULT_PREFS, tab, trendingWindow: "24h", view }, noop);
  return <PhoneHome home={home} initial={null} initialAt={NOW} live={false} nowMs={NOW} tap={noop} trading unreadPosts={false} />;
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
  let last = new Map<string, unknown>();
  return {
    client,
    show: (children: ReactNode) => act(async () => root.render(withQueryClient(client, <AppRouterContext value={router as never}>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}>{children}</ShellPortfolioProvider></PresetPrefsProvider>
    </AppRouterContext>))),
    order: () => rows().map(([symbol]) => symbol),
    text: (symbol: string) => container.querySelector(`[data-list-row$="::${symbol}"]`)?.textContent ?? "",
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

for (const [screen, view] of [["desktop", "list"], ["desktop", "grid"], ["phone", "list"]] as const) {
  test(`${screen} Trending ${view}: a live price draws only its own coin`, async (t) => {
    const listeners: MarketStreamListener[] = [];
    t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
      listeners.push(listener);
      return { state: () => "live", ready: () => true, stop: noop };
    });
    const { client, drawn, show, text } = page(t);
    const coins = [coin("CAT", 0.000025, NOW, "migrated"), coin("DOG", 0.00002, NOW, "migrated"), coin("OWL", 0.000015, NOW, "migrated")];
    const limit = screen === "desktop" ? shownRows("trending", 0) : HOME_PAGE_DEFAULT;
    client.setQueryData(trendingPageOptions("24h", "trending", limit).queryKey, {
      coins, total: 3, page: 1, pages: 1, next_cursor: null, clock_ms: NOW, window: "24h", as_of: asOf,
    } as unknown as HomeCoinsPage);
    await show(screen === "desktop" ? <Desktop coins={coins} tab="trending" view={view} /> : <Phone tab="trending" view={view} />);
    assert.deepEqual(drawn(), ["CAT", "DOG", "OWL"]);
    assert.match(text("DOG"), /\$4K/);
    await act(async () => listeners.forEach((listener) => listener.prices?.({
      checkpoint: 2, prices: [{ coin_type: coinKey(coins[1]!.coin_type)!, usd_price: "0.000045", as_of_ms: NOW + 1_000, fresh_until_ms: NOW + 60_000 }],
    })));
    assert.match(text("DOG"), /\$9K/);
    assert.deepEqual(drawn(), ["DOG"]);
  });
}
