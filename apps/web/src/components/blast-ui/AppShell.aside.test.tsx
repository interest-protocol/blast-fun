import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, testEvent } from "../../../test/fixtures/social/test-dom.ts";

const { window, document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { AppShell } = await import("./AppShell");

/** The page's own offsets: a 64px header, the page's first card at 1000, the column's first card at 144. */
function top(element: HTMLElement): number {
  if (element.matches("#main, #aside")) return 64;
  if (element.matches("[data-page-surface]")) return 1000;
  return element.matches("[data-aside-card]") ? 144 : 0;
}

test("the side column stands below the header and level with the page's first card", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = { push() {}, replace() {}, prefetch() {} };
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    // The header's wrapper has no box, and the phone's bar is hidden at this width.
    const height = this.matches("[data-desk]") ? 64 : this.matches("[data-shell-desk-header], [data-shell-topbar]") ? 0 : 44;
    return new window.DOMRect(0, top(this), 44, height);
  });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const render = (sale: boolean, pathname: string) => act(async () => root.render(
    <AppRouterContext value={router as never}>
      <PathnameContext value={pathname}>
        <AppShell
          aside={<div className="card" data-aside-card="" />}
          desktopHeader={<header data-desk="" />}
          notificationsHref="/notifications"
          phoneChrome={<header data-shell-topbar="" />}
          signedIn={false}
          viewer={null}
        >
          <div data-sale-page={sale ? "" : undefined}>
            <div data-page-head="" />
            <div className="card" data-page-surface="" />
          </div>
        </AppShell>
      </PathnameContext>
    </AppRouterContext>,
  ));
  const aside = () => document.getElementById("aside")!;

  await render(false, "/invites");
  assert.equal(aside().style.marginTop, "856px", "level with the page's first card");
  assert.equal(aside().style.top, "64px", "scrolled, it stops under the header, not behind it");
  assert.equal(aside().hasAttribute("data-placed"), true, "the style sheet draws the column only once it is in place");

  Object.defineProperty(aside(), "offsetHeight", { value: window.innerHeight + 200, configurable: true });
  await act(async () => window.dispatchEvent(testEvent("resize")));
  assert.equal(aside().style.top, "-200px", "a tall column scrolls to its end before it sticks");

  await render(true, "/presale/meridian");
  assert.equal(aside().style.marginTop, "", "presale cards use the shared grid row without a measured margin");

  await render(false, "/");
  assert.equal(document.getElementById("aside"), null, "Home has no side column");
});
