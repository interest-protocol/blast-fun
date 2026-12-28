import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, recordAnimations } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { useShellAction } = await import("./shell-actions.tsx");
const { AppShell } = await import("./AppShell");
const { SocialViewerProvider } = await import("../social/SignInGate.tsx");
const { ShellSwap } = await import("../social/app-home/swap/ShellSwap.tsx");

type Viewer = Readonly<{ signedIn: boolean; sessionPending?: boolean }>;

/** The shell on Home, whose own window is in only once `loaded`. */
async function openHome(t: TestContext, first: Viewer, path = "/") {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const signIn = t.mock.fn();
  const homeSwap = t.mock.fn();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  const navigate = t.mock.fn();
  const router = { bfcacheId: "test", push: navigate, replace: navigate, prefetch() {}, back() {}, forward() {}, refresh() {}, hmrRefresh() {} };
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    motion.all.length = 0;
  });
  function SignIn() {
    useShellAction("openSignIn", signIn);
    return null;
  }
  const search = t.mock.fn();
  function Search() {
    useShellAction("openSearch", search);
    return null;
  }
  function LoadedHome() {
    useShellAction("openHomeSwap", homeSwap);
    return null;
  }
  const show = (viewer: Viewer, loaded = false) => act(async () => root.render(withQueryClient(client, (
    <AppRouterContext value={router}><PathnameContext value={path}><SocialViewerProvider {...viewer}>
      <AppShell notificationsHref="/notifications" overlays={<><SignIn /><Search /><ShellSwap home /></>} phoneChrome={null} signedIn={viewer.signedIn} viewer={null}>
        {loaded ? <LoadedHome /> : <p>Home page</p>}
      </AppShell>
    </SocialViewerProvider></PathnameContext></AppRouterContext>
  ))));
  await show(first);
  const trigger = container.querySelector<HTMLButtonElement>('nav[aria-label="Primary"] button[aria-label="Swap"]')!;
  const press = () => act(async () => { trigger.focus(); trigger.click(); });
  const windows = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
  return { container, trigger, press, windows, show, signIn, homeSwap, search, navigate };
}

test("Swap pressed before Home has loaded opens Home's Swap window, without navigating, and gives focus back on close", async (t) => {
  const { container, trigger, press, windows, navigate } = await openHome(t, { signedIn: true });
  await press();
  assert.equal(windows().length, 1);
  assert.ok(windows()[0]!.querySelector('[aria-label="Pay with SUI. Change coin"]'), "the window Home itself opens, paying with SUI");
  assert.equal(container.querySelector('nav[aria-label="Primary"] [aria-current="page"]')?.getAttribute("aria-label"), "Home");
  assert.equal(navigate.mock.callCount(), 0);

  await act(async () => windows()[0]!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  await act(async () => motion.finishAll());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  assert.equal(windows().length, 0);
  assert.equal(document.activeElement === trigger, true);
});

test("a press while the session is being restored opens Swap, not sign-in, and the window stays when it is", async (t) => {
  const { press, windows, show, signIn } = await openHome(t, { signedIn: false, sessionPending: true });
  await press();
  assert.equal(windows().length, 1);
  await show({ signedIn: true });
  assert.equal(windows().length, 1);
  assert.equal(signIn.mock.callCount(), 0);
});

test("once Home has loaded, only its own window opens; the Swap key is Home's too", async (t) => {
  const { press, windows, show, homeSwap } = await openHome(t, { signedIn: true });
  await act(async () => document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "s", bubbles: true, cancelable: true })));
  assert.equal(windows().length, 0, "the shell leaves S to Home");
  await show({ signedIn: true }, true);
  await press();
  assert.equal(homeSwap.mock.callCount(), 1);
  assert.equal(windows().length, 0);
});

test("a guest's early press asks to sign in, as Home's own does", async (t) => {
  const { press, windows, signIn } = await openHome(t, { signedIn: false });
  await press();
  assert.equal(signIn.mock.callCount(), 1);
  assert.equal(windows().length, 0);
});

test("the Search key pressed before the page runs opens Search on every page but Home, whose own Search takes it", async (t) => {
  for (const [path, opened] of [["/claims", 1], ["/", 0]] as const) {
    const key = new window.KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    document.body.dispatchEvent(key);
    Object.assign(window, { blastEarlyKey: key, blastEarlyAt: performance.now(), blastEarlyPath: window.location.pathname });
    const { search } = await openHome(t, { signedIn: true }, path);
    assert.equal(search.mock.callCount(), opened, path);
    assert.equal((window as unknown as { blastEarlyKey?: unknown }).blastEarlyKey === key, path === "/");
  }
});
