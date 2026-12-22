import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom, type TestElement } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SettingsBackBarView } = await import("./SettingsBackBar");
const { previousPage } = await import("../../blast-ui/previous-page");

import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

/**
 * R3-76-AC-2 (oa41 `viewFor`'s Settings branch and `backbar`): Settings carries
 * a back bar above its title naming the page you came from — Claims when you
 * came from it — and "‹ Profile" on a direct load.
 */

const ORIGIN = "http://127.0.0.1";
const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
const steps: number[] = [];

/** The tab's history as the Navigation API reports it (`paths`, oldest first), standing on the last one. */
function history(paths: readonly string[]) {
  const entries = paths.map((path, index) => ({ url: path.startsWith("http") ? path : `${ORIGIN}${path}`, key: `k${index}`, index }));
  Object.assign(window, { navigation: { currentEntry: entries.at(-1), entries: () => entries } });
  window.history.replaceState(null, "", entries.at(-1)!.url);
  Object.assign(globalThis.history, { go: (delta: number) => void steps.push(delta) });
}

async function mount(t: TestContext): Promise<TestElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  await act(async () =>
    root.render(
      <AppRouterContext value={router}>
        <SettingsBackBarView profileHref="/@kaimoreno" />
      </AppRouterContext>,
    ),
  );
  t.after(async () => {
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
  });
  return container;
}

const link = (container: TestElement) => container.querySelector("a") as TestElement;

test("R3-76-AC-2: a direct load (and the server's HTML) reads ‹ Profile, to one's own profile; the bar is not the page head", async (t) => {
  const html = renderToStaticMarkup(
    <AppRouterContext value={router}>
      <SettingsBackBarView profileHref="/@kaimoreno" />
    </AppRouterContext>,
  );
  assert.match(html, /aria-label="Back to Profile"/);
  history(["/settings"]);
  const container = await mount(t);
  assert.equal(link(container).textContent, "Profile");
  assert.equal(link(container).getAttribute("href"), "/@kaimoreno");
});

test("R3-76-AC-2: from Claims the bar reads ‹ Claims and steps back to it; Settings' own entries are skipped", async (t) => {
  history(["/", "/claims", "/settings", "/settings?sheet=link"]);
  const container = await mount(t);
  assert.equal(link(container).textContent, "Claims");
  assert.equal(link(container).getAttribute("href"), "/claims");
  steps.length = 0;
  await act(async () => link(container).click());
  assert.deepEqual(steps, [-2]);
});

test("R3-76-AC-2: the page before is named as the gate's routeTitle does; one it cannot name, or another site, leaves ‹ Profile", async (t) => {
  history(["/@kaimoreno", "/settings"]);
  assert.equal(link(await mount(t)).textContent, "Profile");
  history(["/unknown", "/settings"]);
  assert.equal(link(await mount(t)).getAttribute("href"), "/@kaimoreno");
  history(["https://example.com/", "/settings"]);
  assert.equal(link(await mount(t)).getAttribute("href"), "/@kaimoreno");
});

test("Back preserves the source query and hash, skipping only in-page history", () => {
  history(["/leaderboard?sort=new#rows", "/coin/x", "/coin/x?interval=6h", "/coin/x?interval=1d"]);
  assert.deepEqual(previousPage(null), { label: "Leaderboard", href: "/leaderboard?sort=new#rows", steps: 3 });
  for (const [path, label] of [
    ["/", "Home"], ["/feed", "Home"], ["/presale/0xabc", "Presale"], ["/notifications", "Notifications"],
    ["/invites", "Invites"], ["/@kai", "@kai"], ["/@kai/followers", "Followers"], ["/coin/y", "Coin"],
    ["/competitions", "Competitions"], ["/p/abc", "Thesis"], ["/launch", "Launch"],
  ] as const) {
    history([path, "/coin/x"]);
    assert.equal(previousPage(null)?.label, label, path);
  }
  for (const path of ["/@broken%", "/unknown", "https://example.com/", "//evil.com"]) {
    history(["/", path, "/coin/x"]);
    assert.equal(previousPage(null), null);
  }
});

test("a copied origin in a later Create step uses the explicit link without Navigation API", () => {
  Reflect.deleteProperty(window, "navigation");
  const source = ORIGIN + "/leaderboard?sort=new#rows";
  window.history.replaceState({}, "", source);
  const state = { blastOrigin: source, blastOriginLength: window.history.length };
  window.history.pushState(state, "", "/create");
  assert.equal(previousPage(source)?.steps, 1);
  window.history.pushState(state, "", "/create#raise");
  assert.deepEqual(previousPage(source), { label: "Leaderboard", href: "/leaderboard?sort=new#rows", steps: 0 });
});
