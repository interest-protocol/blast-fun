import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Suspense } from "react";

import { socialHomePath, withHomeDiscoverDetails, HOME_DEFAULT_QUERY } from "@blast/core/modules/social/contracts/home.ts";

const fixture = "blast.test.appHomeRequest";
type Mode = "slow-top" | "slow-lanes" | "missing" | "legacy" | "fail" | "hang";
const state = { finished: [] as Array<() => void>, headers: {} as Record<string, string>, requests: [] as string[], metrics: [] as unknown[], cookie: undefined as string | undefined, legacyBoard: false, publisher: false, mode: "missing" as Mode };

function localModule(source: string) {
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
}

/** The page's element is the screen. */
function screen(page: { props: Record<string, unknown> }) {
  return page.props;
}

test("Home reads only the tab it reopens on, each on a budget, and paints without a read that fails or hangs", async () => {
  Object.defineProperty(globalThis, fixture, { value: state, configurable: true });
  const at = `globalThis[${JSON.stringify(fixture)}]`;
  const opened = new Set<string>();
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      // In the server component graph Next supplies a reference to the client screen.
      if (specifier === "#web/components/social/app-home/AppHomeScreen.tsx") {
        return localModule("export function AppHomeScreen() {}");
      }
      if (specifier.endsWith("/home-seeds.ts") || specifier.endsWith("/social-reads.ts")) opened.add(specifier);
      if (specifier === "next/headers") {
        return localModule(`export async function headers() { return new Headers(${at}.headers); }
        export async function cookies() { return { get: (name) => name === "blast.appHome.v2" && ${at}.cookie ? { value: ${at}.cookie } : undefined }; }`);
      }
      if (specifier === "next/server" && context.parentURL?.includes("/(social)/feed/")) {
        return localModule(`export async function connection() {}
          export function after(run) { if (run.name === "markHomeServed") ${at}.finished.push(run); else void run(); }`);
      }
      if (specifier === "#web/lib/server-config.ts" && context.parentURL?.endsWith("/launches-read.ts")) {
        return localModule(`export function webConfig() { return { legacyDevHomeBoard: ${at}.legacyBoard, relay: { devHomeBoard: ${at}.publisher } }; }`);
      }
      if (specifier === "#web/lib/launch-flags.server.ts") {
        return localModule("export async function requestLaunchFlags() { return { trading: true }; }");
      }
      if (specifier === "@blast/core/lib/metrics.ts" && context.parentURL?.includes("/(social)/feed/")) {
        return localModule(`export function recordMetric(name, fields) { ${at}.metrics.push([name, fields]); }`);
      }
      if (specifier === "./private-page-read.ts" && /\/(social-reads|launches-read)\.ts$/.test(context.parentURL ?? "")) {
        return localModule(`export async function readPrivateBackendPage(path, _dependencies, signal) {
          ${at}.requests.push(path);
          if (${at}.mode === "legacy" && path.includes("dex_swaps=1")) return new Response(null, { status: 400 });
          if (${at}.mode === "slow-lanes" && path.startsWith("/api/app/home")) await new Promise(resolve => setTimeout(resolve, 50));
          if (${at}.mode === "fail") throw new Error("backend down");
          if (${at}.mode === "hang" || (${at}.mode === "slow-top" && path.includes("sort=trending"))) return await new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
          return new Response(null, { status: 404 });
        }`);
      }
      return next(specifier, context);
    },
  });
  const saved = (prefs: object) => encodeURIComponent(JSON.stringify(prefs));
  const pick = (prefs: unknown) => {
    const { tab, following } = prefs as { tab: string; following: boolean };
    return { tab, following };
  };

  try {
    const { default: Page } = await import("./page.tsx");
    state.headers = { "sec-ch-ua-mobile": "?1" };
    const streamed = await Page({ searchParams: Promise.resolve({ positions: ["1", "0"], ref: "a&b" }) });
    assert.equal(streamed.type, Suspense);
    const html = renderToStaticMarkup(streamed.props.fallback);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /role="status"/);
    assert.doesNotMatch(html, /<(?:button|a|input)\b|data-list-row/);
    assert.match(html, /<noscript><meta http-equiv="refresh" content="0;url=\/\?positions=1&amp;positions=0&amp;ref=a%26b&amp;nojs=1"/);
    assert.deepEqual(state.requests, [], "the fallback needs no reads");
    const plain = await Page({ searchParams: Promise.resolve({ nojs: "1" }) });
    assert.equal(plain.type, streamed.props.children.type, "no-script requests bypass the boundary even on cold starts");
    assert.equal((await Page({})).type, Suspense, "concurrent cold requests can still stream");
    state.headers = {};
    const desktop = await Page({});
    assert.equal(desktop.type, plain.type, "cold dual-layout requests keep the board outside the page fallback");
    state.headers = { "sec-ch-viewport-width": "761", "sec-ch-ua-mobile": "?1" };
    assert.equal((await Page({})).type, plain.type, "landscape desktop markup also stays inline");
    state.headers = {};
    assert.equal(state.finished.length, 4);
    for (const finish of state.finished.splice(0)) finish();

    // Warm visits receive the same board inline, without a reveal script.
    const Home = async (input: Parameters<typeof Page>[0]) => {
      const board = await Page(input);
      assert.equal(state.finished.length, 0);
      assert.equal(board.type, streamed.props.children.type);
      return board.type(board.props);
    };
    const SEED_BUDGET_MS = 1_000;
    const first = await Home({});
    assert.equal(opened.size, 0, "Launches skips the server imports for Trending and Posts");
    const newest = "/api/app/home?window=24h&dex_swaps=1&dex_sides=1&live_metrics=1";
    assert.deepEqual(state.requests.splice(0), [newest], "every reader shares one URL");
    assert.equal(screen(first).trading, true);
    assert.equal(screen(first).publicLaunches, true);
    assert.deepEqual(state.metrics.splice(0), [["social.home", { outcome: "unavailable", read: "app-home" }]], "a read that answers nothing is counted");

    assert.equal(screen(first).phoneOnly, false);
    for (const [headers, expected] of [
      [{ "user-agent": "iPhone; CPU iPhone OS 18_5 like Mac OS X" }, true],
      [{ "user-agent": "Linux; Android 15; Pixel 8 Mobile Safari" }, true],
      [{ "user-agent": "Linux; Android 15; Tablet" }, false],
      [{ "user-agent": "iPad; Mobile Safari" }, false],
      [{ "sec-ch-ua-mobile": "?1" }, true],
      [{ "user-agent": "iPhone", "sec-ch-ua-mobile": "?0" }, false],
      [{ "sec-ch-viewport-width": "760" }, true],
      [{ "sec-ch-viewport-width": "761", "sec-ch-ua-mobile": "?1" }, false],
      [{ "sec-ch-viewport-width": "broken" }, false],
    ] as const) {
      state.headers = { ...headers };
      const personal = screen(await Home({ searchParams: Promise.resolve({ positions: "1" }) }));
      assert.equal(personal.phoneOnly, expected);
      assert.equal(personal.initial, null);
      assert.deepEqual(state.requests.splice(0), []);
    }
    state.headers = {};
    for (const search of [{ positions: "1" }, { followBuys: "1" }, { positions: ["1", "0"], followBuys: "1" }]) {
      const filtered = await Home({ searchParams: Promise.resolve(search) });
      assert.equal(screen(filtered).initial, null);
      assert.equal(screen(filtered).publicLaunches, false);
      assert.deepEqual(state.requests.splice(0), [], "personal filters never paint public rows first");
    }
    await Home({ searchParams: Promise.resolve({ positions: "0" }) });
    assert.deepEqual(state.requests.splice(0), [newest], "inactive filters still seed the board");

    state.mode = "legacy";
    await Home({});
    assert.deepEqual(state.requests.splice(0), [newest, "/api/app/home?window=24h&dex_swaps=1&live_metrics=1", "/api/app/home?window=24h&dex_swaps=1", "/api/app/home?window=24h"]);
    state.legacyBoard = true;
    await Home({});
    assert.deepEqual(state.requests.splice(0), ["/api/app/home?window=24h"], "Dev's current backend supports the base board");
    state.publisher = true;
    await Home({});
    assert.deepEqual(state.requests.splice(0), [newest], "the page leaves the single fallback to the publisher relay");
    state.mode = "missing";
    await Home({});
    assert.deepEqual(state.requests.splice(0), [newest], "the publisher's request shape comes first while configured");
    state.publisher = false;
    state.legacyBoard = false;

    state.cookie = saved({ window: "5m", view: "grid" });
    const grid = await Home({});
    assert.deepEqual(state.requests.splice(0), [newest], "a saved window does not change the board read");
    assert.equal((screen(grid).initialPrefs as { view: string }).view, "grid");

    // The old Following tab, saved or linked, is Trending with its Following chip on. Trending's page is still
    // read: a signed-out visitor sees every coin, and the followed list is the viewer's own browser read.
    const trendingSeed = withHomeDiscoverDetails(socialHomePath({ ...HOME_DEFAULT_QUERY, window: "24h", sort: "trending", limit: 12, presales: true, communityOnly: true, hideZeroTrades: true, dailyGainers: true, promoted: true }));
    state.cookie = saved({ top: true, tape: true });
    const inline = screen(await Home({ searchParams: Promise.resolve({ nojs: "1" }) }));
    assert.equal(inline.topSeed, undefined);
    const topTen = withHomeDiscoverDetails(socialHomePath({ ...HOME_DEFAULT_QUERY, window: "24h", sort: "trending", limit: 10, presales: true, communityOnly: true, hideZeroTrades: true, dailyGainers: true, promoted: true }));
    assert.deepEqual(state.requests.splice(0).sort(), [newest, topTen].sort());
    state.headers = { "sec-ch-ua-mobile": "?1" };
    await Home({});
    assert.deepEqual(state.requests.splice(0), [newest], "the desktop preference adds no reads on a phone");
    state.headers = {};
    const linkedTop = screen(await Home({ searchParams: Promise.resolve({ ref: "abc" }) }));
    assert.equal(linkedTop.topSeed, undefined, "a referral document remains inline without a reveal script");
    assert.deepEqual(state.requests.splice(0).sort(), [newest, topTen].sort());
    state.headers = { "x-blast-home-document": "1" };
    state.mode = "slow-lanes";
    const settled = screen(await Home({}));
    assert.equal(settled.topSeed, undefined, "a completed read requires no React reveal");
    assert.deepEqual(state.requests.splice(0).sort(), [newest, topTen].sort());
    state.mode = "slow-top";
    const streamedTop = screen(await Home({}));
    assert.ok(streamedTop.topSeed instanceof Promise, "the board can render while Top 10 is still pending");
    state.headers = {};
    assert.equal(streamedTop.seeds, null);
    assert.equal(await streamedTop.topSeed, null, "an expired server read falls back to the existing browser query");
    state.requests.splice(0);
    state.mode = "missing";
    state.cookie = saved({ tab: "following" });
    const following = await Home({});
    assert.equal(opened.size, 2, "the saved tab loads its seed helpers");
    assert.deepEqual(state.requests.splice(0), [trendingSeed]);
    assert.deepEqual(pick(screen(following).initialPrefs), { tab: "trending", following: true });
    state.cookie = saved({ tab: "posts" });
    const linked = await Home({ searchParams: Promise.resolve({ tab: "following" }) });
    assert.equal(screen(linked).publicLaunches, false);
    assert.deepEqual(state.requests.splice(0), [trendingSeed], "the link wins over the saved tab");
    assert.deepEqual(pick(screen(linked).initialPrefs), { tab: "trending", following: true });
    const v1 = await Home({ searchParams: Promise.resolve({ src: "following" }) });
    state.requests.splice(0);
    assert.deepEqual(pick(screen(v1).initialPrefs), { tab: "trending", following: true });

    // A legacy volume chip falls back to Trending. The desktop's explicit Volume header requests volume.
    state.cookie = saved({ tab: "trending", trendingWindow: "24h", sort: "volume" });
    await Home({});
    assert.deepEqual(state.requests.splice(0), [trendingSeed], "the saved 24h page filters confirmed zero-trade rows");
    state.cookie = saved({ tab: "trending", trendingWindow: "24h", headerSort: "volume" });
    await Home({});
    assert.deepEqual(state.requests.splice(0), [withHomeDiscoverDetails(socialHomePath({ ...HOME_DEFAULT_QUERY, window: "24h", sort: "trending", limit: 12, presales: true, communityOnly: true, hideZeroTrades: true }))]);
    state.cookie = saved({ tab: "trending", trendingWindow: "1h" });
    await Home({});
    assert.deepEqual(state.requests.splice(0), [withHomeDiscoverDetails(socialHomePath({ ...HOME_DEFAULT_QUERY, window: "1h", sort: "trending", limit: 12, presales: true, communityOnly: true, promoted: true }))], "the 1h page includes quiet community coins");

    state.cookie = saved({ tab: "posts" });
    await Home({});
    assert.deepEqual(state.requests.splice(0), ["/api/social/feed?tab=for_you"]);

    state.cookie = undefined;
    state.mode = "fail";
    const failed = await Home({});
    assert.equal(screen(failed).initial, null);
    state.metrics.splice(0);

    // A hung backend holds the board for the budget, not the relay's own deadline.
    state.cookie = saved({ tab: "posts" });
    state.mode = "hang";
    const started = Date.now();
    const hung = await Home({});
    const waited = Date.now() - started;
    assert.ok(waited >= SEED_BUDGET_MS - 50 && waited < SEED_BUDGET_MS + 1_000, `waited ${waited} ms`);
    assert.equal(screen(hung).seeds, null, "nothing to seed");
    assert.deepEqual(state.metrics.splice(0), [["social.home", { outcome: "timeout", read: "posts" }]]);
  } finally {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixture);
  }
});
