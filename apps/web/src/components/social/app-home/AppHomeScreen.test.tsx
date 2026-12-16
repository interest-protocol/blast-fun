import assert from "node:assert/strict";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { createQuickBuys, useCoinBuy } from "./use-home-controller";
import { APP_HOME_DEFAULT_PREFS } from "./app-home-model";
import { POSTS_SEEN_KEY, UNREAD_POSTS_GAP_MS } from "./posts/unread-posts.ts";

const { document, window } = installTestDom();
const { act, Profiler, Suspense } = await import("react");
const { renderToString } = await import("react-dom/server");
const { createRoot, hydrateRoot } = await import("react-dom/client");
const reactUrl = import.meta.resolve("react");
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith("/AppHomeScreen.tsx")) return next(specifier, context);
    if (specifier === "./use-home-board") {
      const stub = `import { useSyncExternalStore } from ${JSON.stringify(reactUrl)};
        const width = () => document.body.dataset.width ? document.body.dataset.width === "phone" : null;
        export const useOnPhone = () => useSyncExternalStore(() => () => {}, width, () => null);`;
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
    }
    if (specifier === "./use-home-seeds") {
      return { shortCircuit: true, url: "data:text/javascript,export const useHomeSeeds = () => true" };
    }
    if (specifier === "./use-quick-buy") {
      return { shortCircuit: true, url: "data:text/javascript,export const useQuickBuy = () => ({ tap: () => {}, runner: null, walletPending: false })" };
    }
    if (specifier === "./PhoneHome" || specifier === "./desktop/lazy-desktop-home") {
      const name = specifier === "./PhoneHome" ? "PhoneHome" : "DesktopHome";
      const stub = `import { createElement as h, useLayoutEffect } from ${JSON.stringify(reactUrl)};
        export function ${name}({ home, unreadPosts }) {
          if ("${name}" === "DesktopHome" && document.pendingDesktop) {
            document.dispatchEvent(new Event("wait-DesktopHome"));
            throw document.pendingDesktop;
          }
          useLayoutEffect(() => { document.dispatchEvent(new Event("mount-${name}")); }, []);
          return h("section", { "data-frame": "${name}", "data-dot": unreadPosts, key: home.tab },
            ...["launches", "trending", "posts"].map((tab) =>
              h("button", { key: tab, onClick: () => home.openTab(tab) }, tab)));
        }`;
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
    }
    return next(specifier, context);
  },
});
const { AppHomeScreen } = await import("./AppHomeScreen");
hooks.deregister();

for (const phoneOnly of [false, true]) for (const width of ["phone", "desktop"]) test(`${width} hydration chooses the live width after ${phoneOnly ? "phone" : "dual"} SSR`, async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const home = <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
    <AppHomeScreen phoneOnly={phoneOnly} initial={null} initialPrefs={APP_HOME_DEFAULT_PREFS} nowMs={1_764_800_000_000} seeds={null} trading={false} />
  </PresetPrefsProvider>;
  const mounts: string[] = [];
  const mounted = (event: Event) => { mounts.push(event.type); };
  document.body.dataset.width = width;
  document.addEventListener("mount-PhoneHome", mounted);
  document.addEventListener("mount-DesktopHome", mounted);
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    container.innerHTML = renderToString(home);
    const phone = container.querySelector('[data-frame="PhoneHome"]');
    assert.ok(phone);
    const desktop = container.querySelector('[data-frame="DesktopHome"]');
    assert.equal(Boolean(desktop), !phoneOnly);
    assert.equal(Boolean(container.querySelector('[aria-busy="true"][aria-label="Home"]')), phoneOnly);
    const errors: unknown[] = [];
    await act(async () => { root = hydrateRoot(container, home, { onRecoverableError: (error) => errors.push(error) }); });
    assert.deepEqual(errors, []);
    assert.equal(container.querySelector('[aria-busy="true"][aria-label="Home"]'), null);
    assert.deepEqual(mounts, [width === "phone" ? "mount-PhoneHome" : "mount-DesktopHome"]);
    const visible = container.querySelector("[data-frame]");
    assert.equal(visible?.getAttribute("data-frame"), width === "phone" ? "PhoneHome" : "DesktopHome");
    if (width === "phone" || desktop) assert.equal(visible, width === "phone" ? phone : desktop);
    assert.equal(container.querySelectorAll("[data-frame]").length, 1);
  } finally {
    await act(async () => root?.unmount());
    container.remove();
    document.removeEventListener("mount-PhoneHome", mounted);
    document.removeEventListener("mount-DesktopHome", mounted);
    delete document.body.dataset.width;
  }
});

test("a desktop chunk still in flight keeps the streamed rows visible through hydration", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const home = <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
    <Suspense fallback={<p>Waiting for Home</p>}>
      <AppHomeScreen phoneOnly={false} initial={null} initialPrefs={APP_HOME_DEFAULT_PREFS} nowMs={1_764_800_000_000} seeds={null} trading={false} />
    </Suspense>
  </PresetPrefsProvider>;
  document.body.dataset.width = "desktop";
  const pending = Promise.withResolvers<void>();
  let waiting = false;
  const suspend = () => { waiting = true; };
  document.addEventListener("wait-DesktopHome", suspend);
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    container.innerHTML = renderToString(home);
    const frame = container.querySelector('[data-frame="DesktopHome"]');
    assert.ok(frame);
    Reflect.set(document, "pendingDesktop", pending.promise);
    await act(async () => { root = hydrateRoot(container, home, { onRecoverableError: error => errors.push(error) }); });
    assert.ok(waiting);
    assert.ok(!container.querySelector("p"), "page fallback replaced the rows");
    assert.ok(container.querySelector('[data-frame="DesktopHome"]') === frame);
    assert.ok(!frame.closest('[hidden], [style*="display: none"]'));
    Reflect.deleteProperty(document, "pendingDesktop");
    await act(async () => pending.resolve());
    assert.equal(container.querySelectorAll("[data-frame]").length, 1);
    assert.ok(container.querySelector("[data-frame]") === frame);
    assert.deepEqual(errors, []);
  } finally {
    document.removeEventListener("wait-DesktopHome", suspend);
    Reflect.deleteProperty(document, "pendingDesktop");
    await act(async () => { pending.resolve(); root?.unmount(); });
    container.remove();
    delete document.body.dataset.width;
  }
});

test("Home shares one unread count across first-frame layouts and phone tab switches", async (t) => {
  let nowMs = 1_764_800_000_000;
  const seen = nowMs - 60_000;
  window.localStorage.setItem(POSTS_SEEN_KEY, String(seen));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  t.mock.method(Date, "now", () => nowMs);
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    reads.push(String(url));
    return Response.json({ count: 1, more: false, actors: [], as_of: { checkpoint: 1, timestamp_ms: nowMs, lag_ms: 0 } });
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const frames = () => [...container.querySelectorAll("[data-frame]")];
  const show = () => act(async () => root.render(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><AppHomeScreen initial={null} initialPrefs={APP_HOME_DEFAULT_PREFS} nowMs={nowMs} seeds={null} trading={false} /></PresetPrefsProvider>));
  const open = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
    assert.ok(button, label);
    await act(async () => button.click());
  };
  try {
    await show();
    assert.equal(frames().length, 2, "both viewport trees initially mount");
    await waitFor(() => frames().every((frame) => frame.getAttribute("data-dot") === "true"), "both tab strips show the unread dot");
    assert.deepEqual(reads, [`/api/social/feed/new?since=${seen}`]);

    document.body.dataset.width = "phone";
    await show();
    assert.equal(frames().length, 1);
    await open("trending");
    await open("launches");
    assert.equal(reads.length, 1, "list navigation leaves the one count and its throttle in place");
    assert.equal(frames()[0]?.getAttribute("data-dot"), "true");

    nowMs += UNREAD_POSTS_GAP_MS;
    await act(async () => { document.dispatchEvent(testEvent("visibilitychange")); });
    assert.equal(reads.length, 2, "returning to the browser checks once after the gap");
    await open("posts");
    assert.equal(frames()[0]?.getAttribute("data-dot"), "false", "reading Posts clears the dot");
    assert.equal(reads.length, 2, "reading Posts does not make an unread-count request");
    nowMs += 1_000;
    await open("launches");
    assert.equal(reads.at(-1), `/api/social/feed/new?since=${nowMs}`, "the next count starts at the end of the visit to Posts");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.removeItem(POSTS_SEEN_KEY);
    delete document.body.dataset.width;
    Reflect.deleteProperty(document, "visibilityState");
  }
});

test("starting and settling one Quick Buy leaves unrelated rows untouched", async () => {
  const store = createQuickBuys();
  const commits: string[] = [];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  function Row({ coin }: Readonly<{ coin: string }>) {
    const { busy, bought } = useCoinBuy(store, coin);
    return <span aria-busy={busy}>{bought}</span>;
  }
  try {
    await act(async () => root.render(<>
      <Profiler id="moon" onRender={(id) => commits.push(id)}><Row coin="moon" /></Profiler>
      <Profiler id="aug" onRender={(id) => commits.push(id)}><Row coin="aug" /></Profiler>
    </>));
    commits.length = 0;
    await act(async () => store.buy({ type: "start", key: "moon" }));
    assert.equal(container.firstElementChild?.getAttribute("aria-busy"), "true");
    assert.equal(container.lastElementChild?.getAttribute("aria-busy"), "false");
    assert.deepEqual(commits, ["moon"]);
    await act(async () => store.buy({ type: "success", key: "moon" }));
    assert.equal(container.firstElementChild?.getAttribute("aria-busy"), "false");
    assert.equal(container.firstElementChild?.textContent, "1");
    assert.deepEqual(commits, ["moon", "moon"]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("an early navigation keeps the server rows visible and Back resumes hydration without replacing them", async () => {
  const { watchFirstTap, endFirstTap, connectFirstTap } = await import("#web/lib/first-tap.ts");
  const home = <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
    <AppHomeScreen initial={null} initialPrefs={APP_HOME_DEFAULT_PREFS} nowMs={1_764_800_000_000} seeds={null} trading={false} />
  </PresetPrefsProvider>;
  const container = document.createElement("div");
  const target = document.createElement("div");
  target.innerHTML = '<div data-phone-home><div data-list-lane="new"><a href="/coin/test" data-early-coin="ABC">ABC</a></div></div>';
  document.body.append(container, target);
  document.body.dataset.width = "phone";
  const disconnect = connectFirstTap(() => {});
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    container.innerHTML = renderToString(home);
    const phone = container.querySelector('[data-frame="PhoneHome"]');
    assert.ok(phone);
    const { showProgress } = await import("#web/lib/first-tap-progress.ts");
    watchFirstTap(showProgress);
    const link = target.querySelector("a")!;
    link.dispatchEvent(testEvent("pointerdown", { pointerType: "touch", isPrimary: true }));
    await act(async () => {
      assert.equal(link.dispatchEvent(testEvent("click", { detail: 1 })), false);
    });
    const errors: unknown[] = [];
    await act(async () => { root = hydrateRoot(container, home, { onRecoverableError: error => errors.push(error) }); });
    assert.equal(container.querySelectorAll("[data-frame]").length, 2);
    assert.equal(phone.closest("[hidden]"), null);
    assert.equal(container.querySelector("[data-frame]"), phone);
    await act(async () => { window.dispatchEvent(new Event("popstate")); });
    assert.equal(container.querySelectorAll("[data-frame]").length, 1);
    assert.equal(container.querySelector("[data-frame]"), phone);
    assert.deepEqual(errors, []);
  } finally {
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    disconnect();
    endFirstTap();
    await act(async () => root?.unmount());
    container.remove();
    target.remove();
    delete document.body.dataset.width;
  }
});

test("early routing preserves the full Home return path without the Navigation API", async () => {
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { watchFirstTap } = await import("#web/lib/first-tap.ts");
  const { useFirstCoinTap } = await import("./use-first-coin-tap");
  function FirstCoinTap() {
    useFirstCoinTap();
    return null;
  }
  const { useListOrigin, listOriginHistoryState } = await import("#web/components/blast-ui/list-restoration.ts");
  const { previousPage } = await import("#web/components/blast-ui/previous-page.ts");
  const path = "/feed?tab=launches#new";
  const original = window.location.href;
  window.history.replaceState(null, "", path);
  assert.equal(window.navigation, undefined);
  const target = document.createElement("div");
  const host = document.createElement("div");
  target.innerHTML = '<div data-phone-home><div data-list-lane="new"><a href="/coin/test" data-early-coin="ABC">ABC</a></div></div>';
  document.body.append(target, host);
  const root = createRoot(host);
  const requests: string[] = [];
  const router = {
    bfcacheId: "test", back() {}, forward() {}, refresh() {}, prefetch() {}, replace() {},
    push(href: string) { requests.push(href); },
  };
  function Destination() {
    useListOrigin("/coin/test");
    return null;
  }
  try {
    const { showProgress } = await import("#web/lib/first-tap-progress.ts");
    watchFirstTap(showProgress);
    const link = target.querySelector("a")!;
    link.dispatchEvent(testEvent("pointerdown", { pointerType: "touch", isPrimary: true }));
    await act(async () => { link.dispatchEvent(testEvent("click", { detail: 1 })); });
    await act(async () => root.render(<AppRouterContext value={router}><PathnameContext value="/feed">
      <FirstCoinTap />
    </PathnameContext></AppRouterContext>));
    assert.deepEqual(requests, ["/coin/test"]);
    const progress = await waitFor(() => document.querySelector("[data-route-feedback]"), "early navigation progress");
    assert.equal(target.contains(progress), false);
    assert.equal(progress.querySelector(".sr-only")?.textContent, "Opening ABC…");
    assert.equal(progress.childElementCount, 1);
    await act(async () => root.render(<AppRouterContext value={router}><PathnameContext value="/coin/test">
      <FirstCoinTap />
    </PathnameContext></AppRouterContext>));
    assert.equal(progress.isConnected, false);
    window.history.pushState(null, "", "/coin/test");
    await act(async () => root.render(<Destination />));
    assert.deepEqual(previousPage(listOriginHistoryState().blastOrigin), { href: path, label: "Home", steps: 1 });
  } finally {
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    await act(async () => root.unmount());
    target.remove();
    host.remove();
    window.history.replaceState(null, "", original);
  }
});
