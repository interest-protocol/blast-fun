import assert from "node:assert/strict";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { APP_HOME_DEFAULT_PREFS } from "./app-home-model";
import { POSTS_SEEN_KEY, UNREAD_POSTS_GAP_MS } from "./posts/unread-posts.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const reactUrl = import.meta.resolve("react");
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith("/AppHomeScreen.tsx")) return next(specifier, context);
    if (specifier === "./use-home-board") {
      return { shortCircuit: true, url: "data:text/javascript,export const useOnPhone = () => document.body.dataset.width === 'phone' ? true : null" };
    }
    if (specifier === "./use-home-seeds") {
      return { shortCircuit: true, url: "data:text/javascript,export const useHomeSeeds = () => true" };
    }
    if (specifier === "./use-quick-buy") {
      return { shortCircuit: true, url: "data:text/javascript,export const useQuickBuy = () => ({ tap: () => {}, runner: null, walletPending: false })" };
    }
    if (specifier === "./PhoneHome" || specifier === "./desktop/DesktopHome") {
      const name = specifier === "./PhoneHome" ? "PhoneHome" : "DesktopHome";
      const stub = `import { createElement as h } from ${JSON.stringify(reactUrl)};
        export function ${name}({ home, unreadPosts }) {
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
