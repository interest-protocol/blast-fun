import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PageBack } = await import("#web/components/blast-ui/PageBack.tsx");
const { SocialViewerProvider } = await import("./SignInGate");
const { SocialShell } = await import("./SocialShell");
const { SocialAccountContext } = await import("./use-social-account");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

for (const phone of [false, true]) test(`a page's way back joins the helmet in the ${phone ? "phone" : "desktop"} header and never takes its place`, async (t) => {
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
  const show = (back: boolean) => act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}><PathnameContext value="/coin/test">
      <SocialAccountContext value={{ status: "ready", account: null, refresh() {} }}>
        <SocialViewerProvider signedIn={false} callsign={null}>
          <SocialShell>{back ? <PageBack header parent={{ href: "/launch", label: "Launches" }} /> : <p>Page</p>}</SocialShell>
        </SocialViewerProvider>
      </SocialAccountContext>
    </PathnameContext></AppRouterContext>)));
  const links = () => {
    const headers = [...container.querySelectorAll("header")];
    assert.equal(headers.length, 1);
    assert.equal(headers[0]!.hasAttribute("data-shell-topbar"), phone);
    return [...headers[0]!.querySelectorAll("a")];
  };

  await show(false);
  const [resting] = links();
  await show(true);
  const [helmet, back] = links();
  assert.ok(helmet === resting, "the same helmet stays, so nothing moves when the way back arrives");
  assert.equal(helmet!.getAttribute("aria-label"), "Blast home");
  assert.equal(helmet!.getAttribute("href"), "/");
  assert.equal(back!.getAttribute("aria-label"), "Back to Launches");
  assert.equal(back!.getAttribute("href"), "/launch");
});
