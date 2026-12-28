import assert from "node:assert/strict";
import test from "node:test";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { startTransition, Suspense, use, useState } from "react";

import { installTestDom, testEvent } from "../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { PrimaryLink, RouteLink } = await import("./NavigationLink");
const { rememberListOrigin } = await import("./list-restoration.ts");
const { ABANDONED_NAVIGATION_MS } = await import("./nav.ts");
const { RouteFeedback, useIdlePreparation, useOpenedCoin, useOpeningCoin, useRoutePush } = await import("./RouteFeedback.tsx");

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
    return <AppRouterContext value={router}><RouterContext value={linkRouter}><PrimaryLink href="/presale" prefetch={false}>Portfolio</PrimaryLink><PrimaryLink href="/sign-in" onClick={(event) => event.preventDefault()} prefetch={false}>Sign in</PrimaryLink><Suspense fallback={<p>Loading destination</p>}>{read ? <Destination read={read} /> : <p>Home</p>}</Suspense></RouterContext></AppRouterContext>;
  }
  const host = dom.document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/sign-in"]')!.click());
    assert.deepEqual(requests, []);
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/presale"]')!.click());
    assert.deepEqual(requests, ["/presale"]);
    assert.ok(host.querySelector('a[href="/presale"] [data-pending]'));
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

test("phone Launch prefetch waits out a pending coin navigation and resumes after Back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  function Tabs() {
    const ready = useIdlePreparation();
    return <RouteLink href="/coin/moon" prefetch={false} data-ready={ready}>Coin</RouteLink>;
  }

  const host = dom.document.createElement("div");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  const tab = () => host.querySelector("a")!;
  try {
    await act(async () => root.render(
      <RouterContext value={linkRouter}>
        <PathnameContext value={dom.window.location.pathname}>
          <RouteFeedback><Tabs /></RouteFeedback>
        </PathnameContext>
      </RouterContext>,
    ));
    assert.equal(tab().dataset.ready, "false");
    await act(async () => tab().click());
    assert.ok(host.querySelector("[data-route-feedback]"));
    await act(async () => t.mock.timers.tick(1000));
    assert.equal(tab().dataset.ready, "false");
    await act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate")));
    assert.equal(tab().dataset.ready, "false");
    const visibility = t.mock.getter(dom.document, "visibilityState", () => "hidden" as const);
    dom.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    await act(async () => t.mock.timers.tick(1000));
    assert.equal(tab().dataset.ready, "false");
    visibility.mock.restore();
    dom.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    await act(async () => t.mock.timers.tick(1000));
    assert.equal(tab().dataset.ready, "true");
  } finally {
    await act(async () => root.unmount());
    host.remove();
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

  const frame = () => host.querySelector("output")?.textContent;
  function Frame() {
    return <output>{useOpeningCoin()?.name}</output>;
  }

  function View({ pathname }: Readonly<{ pathname: string }>) {
    return (
      <AppRouterContext value={router}>
        <RouterContext value={linkRouter}>
          <PathnameContext value={pathname}>
            <RouteFeedback onBegin={(path) => starts.push(path)}>
              <Menu />
              <Frame />
              <RouteLink href="/coin/moon" destinationCoin={{ symbol: "MOON", name: "Moon", logo: null }} prefetch={false}>Coin</RouteLink>
              <RouteLink href="/presale/sun" destinationCoin={{ symbol: "SUN", name: "Sun", logo: null }} prefetch={false}>Sale</RouteLink>
              <RouteLink href="/presale/star" destinationCoin={{ symbol: "STAR", name: "Star", logo: null, kind: "graduated" }} prefetch={false}>Graduated</RouteLink>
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

    await act(async () => link("/coin/moon").click());
    assert.equal(status()?.textContent, "Opening MOON…");
    assert.equal(frame(), "Moon");
    assert.deepEqual(starts, ["/settings", "/invites", "/invites", "/coin/moon"]);
    await act(async () => {
      dom.window.history.replaceState(null, "", "/");
      root.render(<View pathname="/" />);
    });
    assert.equal(frame(), "", "the frame leaves with the page it covered");
    await act(async () => link("/presale/sun").click());
    assert.equal(status()?.textContent, "Opening SUN…");
    assert.equal(frame(), "", "a raise's page has its own shape");
    await act(async () => link("/presale/star").click());
    assert.equal(frame(), "Star", "a graduated coin opens as a market, whatever its address");
    await act(async () => link("/coin/moon").click());
    assert.equal(status()?.querySelector(".sr-only")?.textContent, "Opening MOON…");
    assert.equal(status()?.childElementCount, 1, "no floating quote or badge");
    await act(async () => link("/invites").click());
    assert.equal(status()?.textContent, "Opening page");
    assert.equal(frame(), "", "a coin's name never stays for the next page");
    await act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate")));
    assert.equal(status(), null);
  } finally {
    await act(async () => root.unmount());
    dom.window.history.replaceState(null, "", pathname);
    host.remove();
  }
});

/** Home with one coin, whose page React draws like Next's router: beside Home, until all of its data is here. */
async function pressedCoin() {
  let arrive!: (value: string) => void;
  const page = new Promise<string>((resolve) => { arrive = resolve; });
  const from = dom.window.location.pathname;
  function Coins() {
    return <output>{`opening ${useOpeningCoin()?.name ?? "none"}, opened ${useOpenedCoin()?.name ?? "none"}`}</output>;
  }
  const view = (pathname: string) => (
    <RouterContext value={linkRouter}>
      <PathnameContext value={pathname}>
        <RouteFeedback>
          <RouteLink href="/coin/moon" destinationCoin={{ symbol: "MOON", name: "Moon", logo: null }} prefetch={false}>Coin</RouteLink>
          <Coins />
          {pathname === from ? null : <Destination read={page} />}
        </RouteFeedback>
      </PathnameContext>
    </RouterContext>
  );
  const host = dom.document.createElement("div");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  const show = (pathname: string) => act(async () => startTransition(() => root.render(view(pathname))));
  await show(from);
  await act(async () => host.querySelector("a")!.click());
  await show("/coin/moon");
  const coins = () => host.querySelector("output")!.textContent;
  assert.equal(coins(), "opening Moon, opened none", "Home stays under the frame while the page is drawn");
  return {
    coins,
    arrive: () => act(async () => arrive("Moon's page")),
    leave: () => show(from),
    back: () => act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"))),
    async close() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("a pressed sale's frame knows the sale its link opens", async () => {
  const sale = `0x${"a".repeat(64)}`;
  function Frame() {
    return <output>{useOpeningCoin()?.presaleId ?? "none"}</output>;
  }
  const host = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<RouterContext value={linkRouter}><PathnameContext value={dom.window.location.pathname}><RouteFeedback>
      <RouteLink href={`/presale/${sale}`} destinationCoin={{ symbol: "MOON", name: "Moon", kind: "graduated", logo: null }} prefetch={false}>Sale</RouteLink>
      <Frame />
    </RouteFeedback></PathnameContext></RouterContext>));
    await act(async () => host.querySelector("a")!.click());
    assert.equal(host.querySelector("output")!.textContent, sale);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("Back while a coin's page is being drawn takes its frame away", async () => {
  const { back, close, coins } = await pressedCoin();
  try {
    await back();
    assert.equal(coins(), "opening none, opened none");
  } finally {
    await close();
  }
});

test("a coin's page that is never drawn to the end gives Home back after the wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { close, coins } = await pressedCoin();
  try {
    await act(async () => t.mock.timers.tick(ABANDONED_NAVIGATION_MS));
    assert.equal(coins(), "opening none, opened none");
  } finally {
    await close();
  }
});

test("a drawn coin's page keeps the pressed coin, and leaving it by code brings no frame back", async () => {
  const { arrive, close, coins, leave } = await pressedCoin();
  try {
    await arrive();
    assert.equal(coins(), "opening none, opened Moon");
    await leave();
    assert.equal(coins(), "opening none, opened none");
  } finally {
    await close();
  }
});

test("only an accepted pointer navigation releases the focused Home coin row", async () => {
  const host = dom.document.createElement("div");
  host.setAttribute("data-list-row", "moon");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  const original = dom.window.location.href;
  try {
    dom.window.history.replaceState(null, "", "/");
    await act(async () => root.render(
      <RouterContext value={linkRouter}>
        <RouteLink href="/coin/moon" prefetch={false}>Coin</RouteLink>
        <RouteLink href="/coin/sun" onNavigate={event => event.preventDefault()} prefetch={false}>Cancel</RouteLink>
        <RouteLink href="/launch" prefetch={false}>Launch</RouteLink>
      </RouterContext>,
    ));
    const [coin, cancel, launch] = host.querySelectorAll("a");
    const click = async (target: HTMLAnchorElement, detail = 1, ctrlKey = false) => {
      target.focus();
      await act(async () => target.dispatchEvent(testEvent("click", { detail, ctrlKey })));
      return dom.document.activeElement === target;
    };
    assert.ok(await click(cancel));
    assert.ok(await click(launch));
    assert.ok(await click(coin, 1, true));
    assert.ok(await click(coin, 0), "keyboard activation keeps focus");
    assert.equal(await click(coin), false);
    host.removeAttribute("data-list-row");
    assert.ok(await click(coin));
  } finally {
    await act(async () => root.unmount());
    dom.window.history.replaceState(null, "", original);
    host.remove();
  }
});

test("a coin's press keeps the page behind it one step back until the coin's page answers", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { history, location } = dom.window;
  const steps: string[] = [];
  const router = { ...linkRouter, push: async () => !!steps.push("push"), replace: async () => !!steps.push("replace") };
  const moon = { symbol: "MOON", name: "Moon", logo: null };
  const host = dom.document.createElement("div");
  dom.document.body.appendChild(host);
  const root = createRoot(host);
  const original = location.href;
  try {
    history.replaceState({ __NA: true, blastLists: "home" }, "", "/");
    await act(async () => root.render(
      <RouterContext value={router}>
        <RouteLink href="/coin/moon" destinationCoin={moon} onNavigate={(event) => event.preventDefault()} prefetch={false}>Cancel</RouteLink>
        <RouteLink href="/presale/moon" destinationCoin={moon} prefetch={false}>Raise</RouteLink>
        <RouteLink href="/coin/moon" destinationCoin={moon} prefetch={false}>Coin</RouteLink>
        <RouteFeedback>{null}</RouteFeedback>
      </RouterContext>,
    ));
    const [cancel, raise, coin] = host.querySelectorAll("a");
    const press = async () => {
      rememberListOrigin("/coin/moon");
      await act(async () => coin!.click());
    };
    const back = () => history.length - JSON.parse(dom.window.sessionStorage.getItem("blast:list-origin")!).fromLength;
    const home = history.length;
    await act(async () => cancel!.click());
    await act(async () => raise!.click());
    assert.equal(history.length, home, "only a page shown before it answers needs the step");
    await press();
    assert.equal(back(), 1, "the coin's own Back finds the page one step back");
    await press();
    assert.equal(history.length, home + 1, "a second press adds no second step");
    assert.equal(back(), 1, "nor does it hide the page from the coin's own Back");
    assert.equal(location.pathname, "/", "the address changes with the page");
    assert.deepEqual(history.state, { __NA: true, blastLists: "home", blastOpening: { over: location.href, at: 0 } });
    assert.deepEqual(steps, ["push", "replace", "replace"]);
    t.mock.timers.tick(ABANDONED_NAVIGATION_MS - 1);
    await press();
    t.mock.timers.tick(ABANDONED_NAVIGATION_MS - 1);
    await press();
    assert.equal(history.length, home + 1, "each press starts the wait again");
    t.mock.timers.tick(ABANDONED_NAVIGATION_MS);
    await press();
    assert.equal(history.length, home + 2, "a page given up leaves the entry to the trader");
    await act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate")));
    await press();
    assert.equal(history.length, home + 3, "so does Back or Forward");
  } finally {
    await act(async () => root.unmount());
    dom.window.sessionStorage.removeItem("blast:list-origin");
    history.replaceState(null, "", original);
    host.remove();
  }
});
