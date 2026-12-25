import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

installTestDom();
// Next's bundler unwraps the picture component; here a plain one stands in.
const picture = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))}; export default ({ unoptimized, ...props }) => createElement("img", props);`;
registerHooks({ resolve: (specifier, context, next) => specifier === "next/image"
  ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(picture)}` } : next(specifier, context) });

const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { styles, parts: [{ AppShell }, { DesktopHeader }] } = await withStyles(() => Promise.all([
  import("../src/components/blast-ui/AppShell.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx"),
]));

const none = () => {};
const router = { push: none, replace: none, refresh: none, back: none, forward: none, prefetch: none, bfcacheId: "" };
const header = (unread: number) => renderToStaticMarkup(
  <AppRouterContext.Provider value={router}><PathnameContext.Provider value="/">
    <AppShell aside={null} desktopHeader={<DesktopHeader account={{ menu: [] }} buy={null} />} home notificationsHref="#signals" phoneChrome={null} signedIn unreadCount={unread} viewer={null}>Rows</AppShell>
  </PathnameContext.Provider></AppRouterContext.Provider>,
);

/** The share of the bell the number lies over, and whether the number shows whole inside its button. */
function readBell(textSize: number) {
  document.documentElement.style.fontSize = `${textSize}%`;
  const link = document.querySelector<HTMLElement>('header [href="#signals"]')!;
  const box = (node: Element) => node.getBoundingClientRect();
  const [button, bell, number] = [box(link), box(link.querySelector("svg")!), box(link.querySelector("em")!)];
  const width = Math.max(0, Math.min(bell.right, number.right) - Math.max(bell.left, number.left));
  const height = Math.max(0, Math.min(bell.bottom, number.bottom) - Math.max(bell.top, number.top));
  const words = link.querySelector<HTMLElement>("em")!;
  return {
    covered: width * height / (bell.width * bell.height),
    inside: number.top >= button.top && number.right <= button.right + 0.5,
    cut: words.scrollWidth > words.clientWidth || words.scrollHeight > words.clientHeight,
  };
}

/** With the browser's text at 200% the number grew over the whole bell, which keeps its size (seen 2026-12-25). */
test("the unread number leaves the bell in sight at every text size", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1440, height: 600 } });
  for (const css of cssOrders(styles)) {
    for (const unread of [3, 12, 120]) {
      await showMarkup(page, header(unread), css);
      const normal = await page.evaluate(readBell, 100);
      for (const textSize of [100, 125, 150, 200]) {
        const { covered, inside, cut } = await page.evaluate(readBell, textSize);
        const at = `${unread} unread, text ${textSize}%`;
        assert.ok(covered <= normal.covered + 0.12, `the number covers ${Math.round(covered * 100)}% of the bell, ${Math.round(normal.covered * 100)}% at normal text: ${at}`);
        assert.deepEqual({ inside, cut }, { inside: true, cut: false }, at);
      }
    }
  }
});
