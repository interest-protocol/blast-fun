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
/** One load for the file: a module gives its sheet up once. */
const { styles, parts: [{ AppShell }, { DesktopHeader }, { TabsRowExample }, { DesktopLane }] } = await withStyles(() => Promise.all([
  import("../src/components/blast-ui/AppShell.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/example-row.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/DesktopLane.tsx"),
]));

const none = () => {};
const router = { push: none, replace: none, refresh: none, back: none, forward: none, prefetch: none, bfcacheId: "" };

const home = renderToStaticMarkup(
  <AppRouterContext.Provider value={router}><PathnameContext.Provider value="/">
    <AppShell aside={null} desktopHeader={<DesktopHeader account={{ menu: [] }} buy={null} lead={null} money={undefined} />} home notificationsHref="#signals" phoneChrome={null} signedIn unreadCount={0} viewer={null}>
      <div data-desktop-home>
        <TabsRowExample />
        <DesktopLane empty="" filter={{}} lane="new" onFilterChange={none} title="New"><p>A coin</p></DesktopLane>
      </div>
    </AppShell>
  </PathnameContext.Provider></AppRouterContext.Provider>,
);

/** What is painted behind the header and a lane's title, which stay in place over the rows. */
function readStrips() {
  const paint = (selector: string, part?: string) => {
    const { backdropFilter, backgroundColor } = getComputedStyle(document.querySelector(selector)!, part);
    return { blur: backdropFilter, solid: /^rgb\(/.test(backgroundColor) };
  };
  return { header: paint("header.bar", "::before"), heading: paint(".lane-hd") };
}

/**
 * A blur is drawn again for every frame of a scroll: on 2026-12-25 these four took desktop Home from 41 pictures a second
 * to 25 on a computer without a graphics chip. The toolbar keeps its one: its lower edge fades, and there the blur shows.
 */
test("rows pass under Home's header and lane titles without a blur, and never show through them", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
  for (const css of cssOrders(styles)) {
    await showMarkup(page, home, css);
    const solid = { blur: "none", solid: true };
    assert.deepEqual(await page.evaluate(readStrips), { header: solid, heading: solid });
  }
});
