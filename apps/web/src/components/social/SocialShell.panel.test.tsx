import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
// Match the App Router. Plain Node resolves next/dynamic to the Pages Router.
registerHooks({ resolve: (specifier, context, next) => next(specifier === "next/dynamic" ? "next/dist/shared/lib/app-dynamic.js" : specifier, context) });
const { act, startTransition, use } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { useHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("./SignInGate");
const { SocialShell } = await import("./SocialShell");
const { SocialAccountContext } = await import("./use-social-account");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

/** A coin's page with its Hotkeys window open, and a Home that is drawn beside it, as Next does, until `homeIsRead`. */
async function openHotkeys(t: TestContext) {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 404 }));
  const client = createTestQueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  // Windows are drawn in the Blast UI root, as in the app.
  host.dataset.blastUi = "";
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); client.clear(); });
  const read = Promise.withResolvers<string>();
  const Home = () => <p>{use(read.promise)}</p>;
  const Coin = () => <button onClick={useHeaderExtras().onHotkeys}>Open Hotkeys</button>;
  const goTo = (pathname: string) => act(async () => startTransition(() => root.render(
    withQueryClient(client, <AppRouterContext value={router}><PathnameContext value={pathname}>
      <SocialAccountContext value={{ status: "ready", account: null, refresh() {} }}>
        <SocialViewerProvider signedIn={false} callsign={null}><SocialShell>{pathname === "/" ? <Home /> : <Coin />}</SocialShell></SocialViewerProvider>
      </SocialAccountContext>
    </PathnameContext></AppRouterContext>))));
  await goTo("/coin/test");
  await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Open Hotkeys")!.click());
  const window = () => document.querySelector('[role="dialog"]');
  await waitFor(window, "the Hotkeys window");
  return {
    goTo,
    isOpen: () => window() !== null,
    homeIsRead: () => act(async () => read.resolve("Home")),
    close: () => act(async () => window()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click()),
  };
}

test("the Hotkeys window still closes after a way to Home that was given up before Home was drawn", async (t) => {
  const { close, goTo, isOpen } = await openHotkeys(t);
  await goTo("/");
  assert.ok(isOpen(), "Home is not drawn yet, so the coin's page stays");
  await goTo("/coin/test");
  await close();
  assert.equal(isOpen(), false);
});

test("the Hotkeys window goes with the coin's page, and the next page opens without it", async (t) => {
  const { goTo, homeIsRead, isOpen } = await openHotkeys(t);
  await goTo("/");
  await homeIsRead();
  assert.equal(isOpen(), false);
  await goTo("/coin/test");
  assert.equal(isOpen(), false);
});
