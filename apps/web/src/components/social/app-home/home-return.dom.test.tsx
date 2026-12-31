import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { appHomeSchema } from "@blast/core/modules/social/contracts/app-home.ts";

import { Board } from "../../../../e2e/stub/home-read.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { UseSocialAccount } from "../use-social-account";
import type { AppHomePrefs } from "./app-home-model";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { notifyManager } = await import("@tanstack/react-query");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialShell } = await import("#web/components/social/SocialShell.tsx");
const { useListContent } = await import("#web/components/blast-ui/list-restoration.ts");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { discoverQuery, followedFiguresQuery, followingCoinPagesQuery } = await import("../coin-home/home-client");
const { AppHomeScreen } = await import("./AppHomeScreen");
const { APP_HOME_DEFAULT_PREFS, APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, parseAppHomePrefs } = await import("./app-home-model");
const { trendingQuery } = await import("./phone-home-model");

notifyManager.setScheduler(queueMicrotask);

const ROW_PX = 64;
const SCREEN_PX = 500;
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
const ACCOUNT = { status: "ready", account: { account_id: "account", wallets: [] }, refresh: () => {} } as unknown as UseSocialAccount;
const token = async () => "token";
const frame = () => act(async () => { await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))); });

let phone = false;

/** Home's lists as columns of rows: a lane each on a computer, one list on the phone. */
const columns = () => {
  const lists = new Map<string, HTMLElement[]>();
  for (const row of document.querySelectorAll<HTMLElement>("[data-home-lists] [data-list-row]")) {
    const column = phone ? "phone" : row.dataset.listLane ?? "";
    lists.set(column, [...lists.get(column) ?? [], row]);
  }
  return [...lists.values()];
};
const longest = () => Math.max(0, ...columns().map((rows) => rows.length));

// jsdom has no layout. Every row is as tall as a phone's, and like a browser the page scrolls no further than its rows reach.
let scrolled = 0;
Object.defineProperty(document.documentElement, "scrollTop", {
  configurable: true,
  get: () => scrolled,
  set: (top: number) => { scrolled = Math.max(0, Math.min(top, longest() * ROW_PX - SCREEN_PX)); },
});
window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  if (!this.matches("[data-list-row]")) return new window.DOMRect();
  const rows = columns().find((column) => column.includes(this)) ?? [this];
  return new window.DOMRect(0, rows.indexOf(this) * ROW_PX - scrolled, 300, ROW_PX);
};

/** The list ends being watched. A reader reaches one by scrolling. */
const ends = new Map<Element, () => void>();
Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: class {
  readonly #targets = new Set<Element>();
  readonly #seen: (entries: readonly { isIntersecting: boolean }[]) => void;
  constructor(seen: (entries: readonly { isIntersecting: boolean }[]) => void) { this.#seen = seen; }
  observe(target: Element) { this.#targets.add(target); ends.set(target, () => this.#seen([{ isIntersecting: true }])); }
  unobserve(target: Element) { this.#targets.delete(target); ends.delete(target); }
  disconnect() { for (const target of this.#targets) ends.delete(target); }
} });
/** The last one in Home's lists: the end of the list itself, under anything else that is watched. */
const reachEnd = () => act(async () => {
  const last = [...document.querySelectorAll("[data-home-lists] *")].findLast((element) => ends.has(element));
  assert.ok(last, "the list has more rows under it");
  ends.get(last)!();
});

// Next's router is not here to take the press.
window.addEventListener("click", (event) => event.preventDefault());
// The kit looks for its root on every render. Without one, each look walks the whole page.
document.body.dataset.blastUi = "";

const board = appHomeSchema.parse(new Board().read("24h", true, {}, true));
const COINS = Object.values(board.columns).flat().slice(0, 40);
const asOf = () => ({ checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 });

const trendingPage = (limit: number) => ({
  window: "24h", clock_ms: Date.now(), as_of: asOf(), page: 1, pages: 3, total: COINS.length, coins: COINS.slice(0, limit),
}) as unknown as HomeCoinsPage;

/** The coin page's part in this: like Home's lists, its tab is kept with the history entry. */
function Coin() {
  useListContent("coin-activity", "holders", () => {});
  return <p>Coin page</p>;
}

/** One of Home's lists: how it is opened, its first rows, and its rows after its end was reached once. */
type HomeList = Readonly<{ name: string; phone: boolean; prefs: Partial<AppHomePrefs>; first: number; grown: number }>;

/** Home with every read already answered, in the real shell, and the ways a reader moves between it and a coin page. */
function openHome(t: TestContext, { phone: onPhone, prefs }: HomeList) {
  phone = onPhone;
  scrolled = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input).includes("/me/watchlist/keys") ? Response.json({ keys: [] }) : new Promise<Response>(() => {}));
  window.matchMedia = ((query: string) => ({ matches: phone && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} })) as never;
  const initialPrefs = { ...APP_HOME_DEFAULT_PREFS, ...prefs };
  document.cookie = appHomePrefsCookieLine(initialPrefs, false);
  // As in the browser, a list the reader left keeps its rows.
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  for (const limit of [10, 20]) client.setQueryData(discoverQuery(trendingQuery("24h", "trending", limit), true).queryKey, trendingPage(limit));
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    client.clear();
    window.history.pushState(null, "", "/");
  });
  const show = (screen: ReactNode) => act(async () => root.render(
    <QueryProvider client={client}><AppRouterContext value={router as never}><PathnameContext value={window.location.pathname}>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
        <SocialViewerProvider signedIn sessionIdentity="first" callsign="viewer" getAccessToken={token}><SocialAccountContext value={ACCOUNT}>
          <ToastProvider><SocialShell trading={false}>{screen}</SocialShell></ToastProvider>
        </SocialAccountContext></SocialViewerProvider>
      </PresetPrefsProvider>
    </PathnameContext></AppRouterContext></QueryProvider>,
  ));
  const land = async (queryKey: readonly unknown[], data: unknown) => {
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, data);
  };
  const home = () => show(<AppHomeScreen initial={board} initialPrefs={initialPrefs} nowMs={Date.now()} seeds={null} trading={false} />);
  return {
    /** A viewer's own reads start empty for each session, so Following's answer lands after the first mount. */
    async open() {
      await home();
      await act(async () => {
        await land(followedFiguresQuery(COINS.map((coin) => coin.coin_type).toSorted(), "24h").queryKey, { coins: COINS, missing: [], as_of: asOf() });
        await land(followingCoinPagesQuery(token, "viewer", "24h", 50).queryKey, {
          pageParams: [1], pages: [{ mode: "coins", window: "24h", following: 1, coins: COINS, page: 1, pages: 1, total: COINS.length, as_of: asOf() }],
        });
      });
      await frame();
    },
    async pressCoin(row: HTMLElement) {
      const link = row.querySelector<HTMLAnchorElement>('a[href^="/coin/"]');
      assert.ok(link);
      await act(async () => link.click());
      if (window.location.pathname === "/") window.history.pushState({}, "", link.href);
      await show(<Coin />);
    },
    /** The browser goes back first, and the router mounts Home after it. */
    async back() {
      await act(async () => {
        const popped = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
        window.history.back();
        await popped;
      });
      await home();
    },
    async homeLink() {
      window.history.pushState({}, "", "/");
      scrolled = 0;
      await home();
    },
  };
}

const LISTS: readonly HomeList[] = [
  { name: "Launches on a computer", phone: false, prefs: {}, first: 9, grown: 13 },
  { name: "Trending on the phone", phone: true, prefs: { tab: "trending" }, first: 10, grown: 20 },
  { name: "Following on the phone", phone: true, prefs: { tab: "trending", following: true }, first: 20, grown: 30 },
];
for (const list of LISTS) test(`${list.name}: Back has every row it was left with, at the same place, and a fresh Home starts at its first rows`, async (t) => {
  const at = openHome(t, list);
  await at.open();
  assert.equal(longest(), list.first);
  await reachEnd();
  assert.equal(longest(), list.grown);

  document.documentElement.scrollTop = (list.grown - 6) * ROW_PX;
  const place = scrolled;
  assert.ok(place > list.first * ROW_PX - SCREEN_PX, "further down than the first rows reach");
  await at.pressCoin(columns()[0]!.at(-4)!);
  assert.equal(longest(), 0);

  await at.back();
  assert.equal(longest(), list.grown, "the rows are there when Home comes back");
  await frame();
  assert.equal(scrolled, place);

  await at.pressCoin(columns()[0]!.at(-4)!);
  await at.homeLink();
  await frame();
  assert.equal(longest(), list.first, "a fresh Home does not take the older visit's number");
  assert.equal(scrolled, 0);
});

// Fails if Back brings the columns of the entry it returns to over the ones chosen since, by whoever uses the page now.
test("Back brings a list's choices back, and leaves the columns as they were chosen since", async (t) => {
  const at = openHome(t, { name: "", phone: false, prefs: { tab: "trending", sort: "movers", columns: ["graduating", "new"] }, first: 0, grown: 0 });
  await at.open();
  await at.pressCoin(columns()[0]![0]!);
  document.cookie = appHomePrefsCookieLine({ ...APP_HOME_DEFAULT_PREFS, focus: true, columns: ["graduated"], hidden: { new: ["graph"] } }, false);
  await at.back();
  await frame();
  const { tab, sort, focus, columns: kept, hidden } = parseAppHomePrefs(document.cookie.split("; ").find((pair) => pair.startsWith(APP_HOME_PREFS_COOKIE))!.split("=")[1]);
  assert.deepEqual({ tab, sort, focus, kept, hidden }, { tab: "trending", sort: "movers", focus: true, kept: ["graduated"], hidden: { new: ["graph"] } });
});
