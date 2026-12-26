import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { ReactNode } from "react";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useMemo } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { usePublishHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { PageBack } = await import("#web/components/blast-ui/PageBack.tsx");
const { SocialViewerProvider } = await import("./SignInGate");
const { SocialShell } = await import("./SocialShell");
const { SocialAccountContext } = await import("./use-social-account");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

/** The shell round whatever `show` is given, at a phone's or a computer's width. */
function openShell(t: TestContext, phone: boolean) {
  const media = window.matchMedia;
  const atWidth = (query: string) => ({ ...media(query), matches: query.includes("max-width") && phone });
  t.mock.method(window, "matchMedia", atWidth);
  t.mock.method(globalThis, "matchMedia", atWidth);
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  const show = (page: ReactNode) => act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><PathnameContext value="/coin/test">
      <SocialAccountContext value={{ status: "ready", account: null, refresh() {} }}>
        <SocialViewerProvider signedIn={false} callsign={null}>
          <SocialShell>{page}</SocialShell>
        </SocialViewerProvider>
      </SocialAccountContext>
    </PathnameContext></AppRouterContext>)));
  const links = () => {
    const headers = [...container.querySelectorAll("header")];
    assert.equal(headers.length, 1);
    assert.equal(headers[0]!.hasAttribute("data-shell-topbar"), phone);
    return [...headers[0]!.querySelectorAll("a")];
  };
  return { show, links };
}

for (const phone of [false, true]) test(`a page's way back joins the helmet in the ${phone ? "phone" : "desktop"} header and never takes its place`, async (t) => {
  const { show, links } = openShell(t, phone);
  await show(<p>Page</p>);
  const [resting] = links();
  await show(<PageBack header parent={{ href: "/launch", label: "Launches" }} />);
  const [helmet, back] = links();
  assert.ok(helmet === resting, "the same helmet stays, so nothing moves when the way back arrives");
  assert.equal(helmet!.getAttribute("aria-label"), "Blast home");
  assert.equal(helmet!.getAttribute("href"), "/");
  assert.equal(back!.getAttribute("aria-label"), "Back to Launches");
  assert.equal(back!.getAttribute("href"), "/launch");
});

/** Home, as far as the header knows it. */
function Home({ on }: Readonly<{ on: boolean }>) {
  const buyMode = useMemo(() => ({ on, toggle() {} }), [on]);
  usePublishHeaderExtras({ buy: null, buyMode });
  return null;
}

test("the logo is in Blast mode only while a press on Home trades, and stays the same logo throughout", async (t) => {
  const { show, links } = openShell(t, false);
  await show(<Home on={false} />);
  const [resting] = links();
  for (const [page, mode] of [[<Home key="on" on />, true], [<Home key="off" on={false} />, false], [<Home key="again" on />, true], [<p key="away">Page</p>, false]] as const) {
    await show(page);
    const [logo] = links();
    assert.ok(logo === resting, "one element, so the change can turn round halfway");
    assert.equal(logo!.hasAttribute("data-blast-mode"), mode);
    assert.equal(logo!.getAttribute("aria-label"), "Blast home");
  }
});
