import assert from "node:assert/strict";
import test from "node:test";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { Suspense, use, useState } from "react";

import { installTestDom, testEvent } from "../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { PrimaryLink, RouteLink } = await import("./NavigationLink");
const { RouteFeedback, useRoutePush } = await import("./RouteFeedback.tsx");

// Node resolves Link's Pages entry; the navigation handler is shared.
const linkRouter = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};

function Destination({ read }: Readonly<{ read: Promise<string> }>) {
  return <p>{use(read)}</p>;
}

test("primary navigation marks a pending link without a loading overlay; prevented links stay put", async () => {
  let resolve!: (value: string) => void;
  const destination = new Promise<string>((done) => { resolve = done; });
  const requests: string[] = [];
  function App() {
    const [read, setRead] = useState<Promise<string> | null>(null);
    const router = {
      bfcacheId: "test", back() {}, forward() {}, refresh() {}, prefetch() {}, replace() {},
      push(href: string) { requests.push(href); setRead(destination); },
    } satisfies AppRouterInstance;
    return <AppRouterContext value={router}><RouterContext value={linkRouter}><PrimaryLink href="/portfolio" prefetch={false}>Portfolio</PrimaryLink><PrimaryLink href="/sign-in" onClick={(event) => event.preventDefault()} prefetch={false}>Sign in</PrimaryLink><Suspense fallback={<p>Loading destination</p>}>{read ? <Destination read={read} /> : <p>Home</p>}</Suspense></RouterContext></AppRouterContext>;
  }
  const host = dom.document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/sign-in"]')!.click());
    assert.deepEqual(requests, []);
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/portfolio"]')!.click());
    assert.deepEqual(requests, ["/portfolio"]);
    assert.ok(host.querySelector('a[href="/portfolio"] [data-pending]'));
    assert.doesNotMatch(dom.document.body.textContent, /Loading page/);
    assert.equal(dom.document.querySelector('[role="status"]'), null);
    assert.match(host.textContent, /Home/);
    await act(async () => { resolve("Your portfolio"); });
    assert.match(host.textContent, /Your portfolio/);
    assert.equal(host.querySelector("[data-pending]"), null);
    assert.doesNotMatch(dom.document.body.textContent, /Loading page/);
  } finally {
    await act(async () => root.unmount());
    dom.document.body.removeChild(host);
  }
});

test("route feedback survives the initiating control and clears on commit or browser Back", async () => {
  const requests: string[] = [];
  const starts: string[] = [];
  const router = {
    bfcacheId: "test", back() {}, forward() {}, refresh() {}, prefetch() {}, replace() {},
    push(href: string) { requests.push(href); },
  } satisfies AppRouterInstance;

  function Menu() {
    const [open, setOpen] = useState(true);
    const push = useRoutePush();
    return open ? (
      <>
        <RouteLink href="/settings" onNavigate={(event) => event.preventDefault()} prefetch={false}>Cancel</RouteLink>
        <button onClick={() => { push("/settings"); setOpen(false); }}>Settings</button>
      </>
    ) : null;
  }

  function View({ pathname }: Readonly<{ pathname: string }>) {
    return (
      <AppRouterContext value={router}>
        <RouterContext value={linkRouter}>
          <PathnameContext value={pathname}>
            <RouteFeedback onBegin={(path) => starts.push(path)}>
              <Menu />
              <RouteLink href="/invites" prefetch={false}>Invites</RouteLink>
              <RouteLink href={pathname + "#top"} prefetch={false}>This page</RouteLink>
            </RouteFeedback>
          </PathnameContext>
        </RouterContext>
      </AppRouterContext>
    );
  }

  const host = dom.document.createElement("div");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  const status = () => host.querySelector('[data-route-feedback][role="status"]');
  const link = (href: string) => host.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!;
  const pathname = dom.window.location.pathname;
  try {
    await act(async () => root.render(<View pathname={pathname} />));
    await act(async () => link("/settings").click());
    await act(async () => link(pathname + "#top").click());
    await act(async () => link("/invites").dispatchEvent(testEvent("click", { ctrlKey: true })));
    assert.equal(status(), null);

    await act(async () => host.querySelector("button")!.click());
    assert.deepEqual(requests, ["/settings"]);
    assert.deepEqual(starts, ["/settings"], "cancelled, modified and same-page clicks do not warm routes");
    assert.equal(host.querySelector("button"), null);
    assert.equal(status()?.textContent, "Opening page");

    await act(async () => {
      dom.window.history.pushState(null, "", "/settings");
      root.render(<View pathname="/settings" />);
    });
    assert.equal(status(), null);

    await act(async () => link("/invites").click());
    assert.ok(status());

    await act(async () => link("/settings#top").click());
    assert.equal(status(), null);

    await act(async () => link("/invites").click());
    assert.ok(status());

    assert.deepEqual(starts, ["/settings", "/invites", "/invites"]);
    await act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate")));
    assert.equal(status(), null);
  } finally {
    await act(async () => root.unmount());
    dom.window.history.replaceState(null, "", pathname);
    host.remove();
  }
});
