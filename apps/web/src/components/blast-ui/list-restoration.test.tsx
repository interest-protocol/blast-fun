import assert from "node:assert/strict";
import test from "node:test";
import { StrictMode, useState, type ReactNode } from "react";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { captureLists, carryLists, positionOf, restorePosition, initialListContent, savedList, savedListContent, saveListContent, useListContent, useListVisit, useListOrigin, useListRestoration, useListTraversal } = await import("./list-restoration");
const frame = () => act(async () => { await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))); });

test("history entries restore multiple expansions, loaded pages, focus and a nested scroll anchor once", async t => {
  const container = document.createElement("div");
  container.style.overflowY = "auto";
  Object.defineProperties(container, { scrollHeight: { value: 2000 }, clientHeight: { value: 400 } });
  document.body.append(container);
  const rect = (top: number) => ({ top, bottom: top + 100, left: 0, right: 400, width: 400, height: 100, x: 0, y: top, toJSON: () => ({}) });
  container.getBoundingClientRect = () => rect(40);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });
  const first = { expanded: ["a", "b"], rows: ["a", "b", "c"], search: "sale", page: 2 };
  const second = { expanded: ["c"], rows: ["c"], search: "other", page: 1 };
  const restoredHref = "/presale/b";
  let change: (value: typeof first) => void = () => {};
  function List() {
    const [value, setValue] = useState(second);
    change = setValue;
    const ref = useListRestoration("catalog:reader", value, setValue);
    return <div ref={ref} data-page={value.page}>
      {value.rows.includes("b") ? <div data-visual-copy inert><a data-list-row="b" href={restoredHref}>Copy of b</a></div> : null}
      {value.rows.map(id => <div data-list-row={id} data-expanded={value.expanded.includes(id)} key={id} ref={node => { if (node) node.getBoundingClientRect = () => rect(500 - container.scrollTop); }}><a href={`/presale/${id}`}>{id}</a></div>)}
    </div>;
  }
  window.history.replaceState({
    __NA: true,
    blastLists: {
      "catalog:reader": { value: first, position: { top: 0, left: 0, row: null, offset: 0, focus: null } },
    },
  }, "", "/presale?sort=backed");
  await act(async () => root.render(<List />));
  await frame();
  assert.equal(container.querySelector("[data-page]")?.getAttribute("data-page"), "2");
  container.scrollTop = 450;
  container.querySelector<HTMLAnchorElement>('div[data-list-row="b"] a')!.focus();
  captureLists();
  const entryA = structuredClone(window.history.state);
  assert.equal(entryA.__NA, true, "Next's history fields survive capture");
  assert.deepEqual(savedList<typeof first>("catalog:reader")?.value, first);
  window.history.pushState({}, "", "/presale?status=ended");
  await act(async () => change(second));
  container.scrollTop = 120;
  captureLists();
  const entryB = structuredClone(window.history.state);
  await act(async () => {
    window.history.replaceState(entryA, "", "/presale?sort=backed");
    window.dispatchEvent(new window.PopStateEvent("popstate", { state: entryA }));
  });
  await frame();
  assert.equal(container.querySelector("[data-page]")?.getAttribute("data-page"), "2");
  assert.equal(container.querySelectorAll('[data-expanded="true"]').length, 2);
  assert.equal(container.scrollTop, 450);
  assert.equal(document.activeElement?.getAttribute("href"), restoredHref);
  assert.equal(document.activeElement?.textContent, "b", "focus returns to the original row");
  container.scrollTop = 470;
  container.querySelector("[data-page]")!.append(document.createElement("span"));
  await frame();
  assert.equal(container.scrollTop, 470, "a later background update never replays restoration");
  await act(async () => {
    window.history.replaceState(entryB, "", "/presale?status=ended");
    window.dispatchEvent(new window.PopStateEvent("popstate", { state: entryB }));
  });
  await frame();
  assert.equal(container.querySelectorAll("[data-list-row]").length, 1);
  assert.equal(container.scrollTop, 120);
  assert.deepEqual(savedList<typeof first>("catalog:reader")?.value, second);
});

test("a refresh and reload keep Trades, while Back to a fresh visit opens Holders", async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
  });
  const identity = "coin-activity:example";
  function Coin({ market }: { market: string }) {
    const visit = useListVisit<string>();
    return <Activity key={market} visit={visit} />;
  }
  function Activity({ visit }: { visit: ReturnType<typeof useListVisit<string>> }) {
    const [tab, setTab] = useState("holders");
    useListContent(identity, tab, setTab, { visit });
    return <span>{tab}</span>;
  }

  window.history.replaceState({}, "", "/coin/example");
  window.history.pushState({}, "");
  saveListContent(identity, "trades");
  await act(async () => root.render(<Coin market="curve" />));
  assert.equal(container.textContent, "trades");
  window.history.replaceState({ __NA: true }, "");
  await act(async () => root.render(<Coin market="pool" />));
  assert.deepEqual(window.history.state, { __NA: true, blastListContent: { [identity]: "trades" } });
  await act(async () => root.render(<Coin market="pool" key="reload" />));
  assert.equal(container.textContent, "trades");

  await act(async () => {
    window.history.back();
    await new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
  });
  assert.equal(container.textContent, "holders");
  assert.equal(window.history.state.blastListContent, undefined);

  saveListContent(identity, "trades");
  await act(async () => root.render(<Coin market="pool" key="reload" />));
  assert.equal(container.textContent, "trades");
  const before = window.history.length;
  window.history.pushState({}, "", "/coin/example?interval=15m");
  assert.equal(window.history.length, before);
  await act(async () => root.render(<Coin market="pool" key="reload" />));
  assert.equal(container.textContent, "holders");
});

test("a router refresh keeps the list origin without giving it to another entry for the same coin", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
  });

  function Coin({ version }: Readonly<{ version: number }>) {
    return <span data-version={version}>{useListOrigin("coin") ?? "Browse"}</span>;
  }

  const from = new URL("/", window.location.href).href;
  window.history.replaceState({}, "", "/coin/example");
  window.history.pushState({ blastOrigin: from, blastOriginEntry: "source-entry" }, "");
  await act(async () => root.render(<Coin version={1} />));
  assert.equal(container.textContent, from);

  window.history.replaceState({ __NA: true }, "");
  await act(async () => root.render(<Coin version={2} />));
  assert.deepEqual(window.history.state, { __NA: true, blastOrigin: from, blastOriginEntry: "source-entry" });

  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
  });
  assert.equal(container.textContent, "Browse");
});

test("a list can restore the browser's back entry after the router replaces its state", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
  });

  function List() {
    const [search, setSearch] = useState("");
    const ref = useListRestoration("bonding:public", search, setSearch);
    return <div ref={ref}>{search}</div>;
  }
  function Coin() {
    return <span>{useListOrigin("coin")}</span>;
  }

  window.history.replaceState({
    blastLists: {
      "bonding:public": {
        value: "Blasty",
        position: { top: 0, left: 0, row: null, offset: 0, focus: null },
      },
    },
  }, "", "/");
  window.history.pushState({ blastOrigin: window.location.href }, "", "/coin/example");
  await act(async () => root.render(<Coin />));
  await act(async () => {
    window.history.back();
    await new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.replaceState({ __NA: true }, "");
    root.render(<List />);
  });
  assert.equal(container.textContent, "Blasty");
  assert.equal(savedList<string>("bonding:public")?.value, "Blasty");
});

test("Home ignores an old snapshot on reload and restores its latest state on repeated Back from a detail page", async (t) => {
  const container = document.createElement("div");
  container.style.overflowY = "auto";
  Object.defineProperties(container, { scrollHeight: { value: 2000 }, clientHeight: { value: 400 } });
  document.body.append(container);
  const root = createRoot(container);
  const mountBackDestination = () => {
    // The router can mount Home and replace its history state before the shell observes popstate.
    window.history.replaceState({ __NA: true }, "");
    flushSync(() => render(<Home loading />));
  };
  window.addEventListener("popstate", mountBackDestination, { capture: true, once: true });
  Object.defineProperty(window.performance, "getEntriesByType", { configurable: true, value: () => [{ type: "reload", name: window.location.href }] });
  t.after(async () => {
    window.removeEventListener("popstate", mountBackDestination, true);
    await act(async () => root.unmount());
    container.remove();
    Reflect.deleteProperty(window.performance, "getEntriesByType");
    window.history.replaceState(null, "", "/");
  });

  const detailHref = "/coin/bcat";
  const isHome = (path: string) => path === "/";
  function Shell({ children }: Readonly<{ children: ReactNode }>) {
    useListTraversal(isHome);
    return children;
  }
  const render = (page: ReactNode) => root.render(<Shell>{page}</Shell>);

  function OrderedCoins() {
    const [order, setOrder] = useState<readonly string[]>([]);
    useListContent("home:coins", order, setOrder);
    return <output>{order.join(", ")}</output>;
  }
  function Home({ loading, previewBusy = false }: { loading: boolean; previewBusy?: boolean }) {
    const [preview, setPreview] = useState<string | null>(null);
    const ref = useListRestoration("home:reader", preview, setPreview, { restoreOnMount: "history-traversal" });
    return <div ref={ref}>
      <OrderedCoins />
      {loading ? <div aria-busy="true" /> : <>
        <a aria-expanded={preview === "BCAT"} data-list-row="bcat" href={detailHref} ref={(row) => {
          if (row) row.getBoundingClientRect = () => new window.DOMRect(0, 320 - container.scrollTop, 400, 200);
        }}>BCAT</a>
        <button onClick={() => setPreview((current) => current ? null : "BCAT")}>Toggle BCAT</button>
        {previewBusy ? <div aria-busy="true" /> : null}
      </>}
    </div>;
  }
  function Detail() {
    return <span>{useListOrigin("bcat")}</span>;
  }

  window.history.replaceState({
    blastLists: { "home:reader": { value: "BCAT", position: { top: 0, left: 0, row: "bcat", offset: 100, focus: "/coin/bcat" } } },
    blastListContent: { "home:coins": ["BCAT"] },
  }, "", "/?src=watchlist&page=2");
  container.scrollTop = 320;
  await act(async () => render(<Home loading />));
  await act(async () => render(<Home loading={false} />));
  await frame();
  const coin = () => container.querySelector<HTMLAnchorElement>('a[href="/coin/bcat"]');
  assert.equal(coin()?.getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement, document.body);
  assert.equal(container.scrollTop, 320);
  assert.equal(savedList<string | null>("home:reader")?.value, null);

  container.scrollTop = 220;
  coin()?.focus();
  await act(async () => container.querySelector("button")!.click());
  saveListContent("home:coins", ["BCAT"]);
  window.history.pushState({ blastOrigin: window.location.href }, "", "/coin/bcat");
  container.scrollTop = 320;
  await act(async () => render(<Detail />));
  await act(async () => {
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.back();
    await popped;
  });
  await frame();
  assert.equal(container.scrollTop, 320, "the scroll anchor waits for the row");
  await act(async () => render(<Home loading={false} previewBusy />));
  await frame();
  assert.equal(coin()?.getAttribute("aria-expanded"), "true");
  assert.equal(container.querySelector("output")?.textContent, "BCAT");
  assert.equal(container.scrollTop, 320, "loading preview content still holds the scroll anchor");
  await act(async () => container.querySelector("button")!.click());
  assert.equal(savedList<string | null>("home:reader")?.value, null, "closing a preview saves while its content is busy");
  await act(async () => render(<Home loading={false} />));
  await frame();
  assert.equal(document.activeElement, coin());
  assert.equal(container.scrollTop, 220);

  container.scrollTop = 180;
  // Forward can leave before the browser dispatches scrollend.
  container.dispatchEvent(new window.Event("scroll"));
  await act(async () => {
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.forward();
    await popped;
    render(<Detail />);
  });
  container.scrollTop = 0;
  await act(async () => {
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.back();
    await popped;
    render(<Home loading={false} />);
  });
  await frame();
  assert.equal(coin()?.getAttribute("aria-expanded"), "false");
  assert.equal(container.scrollTop, 180);

  await act(async () => render(<Detail />));
  window.history.pushState({}, "", "/?src=following");
  await act(async () => render(<Home loading={false} />));
  await frame();
  await act(async () => container.querySelector("button")!.click());
  await act(async () => {
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.back();
    await popped;
    render(<Detail />);
  });
  await act(async () => {
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.forward();
    await popped;
    render(<Home loading={false} />);
  });
  await frame();
  assert.equal(coin()?.getAttribute("aria-expanded"), "true");
});

test("a return starts at the saved list size only for the matching history entry", async (t) => {
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    window.history.replaceState(null, "", "/");
  });
  const isHome = (pathname: string) => pathname === "/";
  function Shell() {
    useListTraversal(isHome);
    return null;
  }
  await act(async () => root.render(<Shell />));
  const state = { blastListContent: { launches: 4 } };
  window.history.replaceState(state, "", "/?board=1");
  assert.equal(initialListContent("launches", 0), 0);
  window.dispatchEvent(new window.PopStateEvent("popstate", { state }));
  window.history.replaceState({ __NA: true }, "");
  assert.equal(initialListContent("launches", 0), 4);
  assert.equal(initialListContent("following", 0), 0);
  window.history.replaceState(null, "", "/?board=2");
  assert.equal(initialListContent("launches", 0), 0);
});

test("Back opens a list as long as it was left and keeps its place when the list answers the restored focus", async (t) => {
  const container = document.createElement("div");
  container.style.overflowY = "auto";
  Object.defineProperties(container, { scrollHeight: { value: 2000 }, clientHeight: { value: 400 } });
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
  });
  const detailHref = "/coin/cant";
  const isHome = (path: string) => path === "/";
  function Shell({ children }: Readonly<{ children: ReactNode }>) {
    useListTraversal(isHome);
    return children;
  }
  function Coins() {
    const [pages, setPages] = useState(() => initialListContent("coins:pages", 1));
    useListContent("coins:pages", pages, setPages);
    // Like Home's lanes: a row that takes the focus is moved clear of the titles above it on the next frame.
    return <div data-pages={pages} onFocus={() => window.requestAnimationFrame(() => { container.scrollTop -= 200; })}>
      <button onClick={() => setPages(3)}>Reach the end</button>
      <a data-list-row="cant" href={detailHref} onClick={(event) => event.preventDefault()} ref={(row) => {
        if (row) row.getBoundingClientRect = () => new window.DOMRect(0, 700 - container.scrollTop, 400, 72);
      }}>CANT</a>
    </div>;
  }
  function Home({ list = "launches" }: Readonly<{ list?: string }>) {
    const ref = useListRestoration("home:pages", null, () => {}, { restoreOnMount: "history-traversal" });
    return <div ref={ref}><Coins key={list} /></div>;
  }
  // A page with a list of its own hears Back first, and claims what the entry had saved.
  function CoinPage() {
    useListContent("coin:tab", "holders", () => {});
    return null;
  }
  const show = (page: ReactNode) => act(async () => root.render(<Shell>{page}</Shell>));
  const pages = () => container.querySelector("[data-pages]")?.getAttribute("data-pages");

  await show(<Home />);
  await frame();
  await act(async () => container.querySelector("button")!.click());
  container.scrollTop = 600;
  await act(async () => container.querySelector("a")!.click());
  window.history.pushState({}, "", detailHref);
  await show(<CoinPage />);
  container.scrollTop = 0;
  await act(async () => {
    const popped = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    window.history.back();
    await popped;
  });
  await show(<Home />);
  assert.equal(pages(), "3");
  await frame();
  assert.equal(document.activeElement?.textContent, "CANT");
  await frame();
  assert.equal(container.scrollTop, 600);
  await show(<Home list="another tab" />);
  assert.equal(pages(), "1", "a list opened later in the visit starts at its first page");
});

test("selecting Profile keeps the reader where they are, or where it starts, while browser Back restores the saved position", async t => {
  const { showProfileSection } = await import("./nav.ts");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const page = document.scrollingElement ?? document.documentElement;
  t.mock.method(window, "scrollTo", (options: ScrollToOptions) => { page.scrollTop = options.top ?? 0; });
  t.mock.method(window, "scrollBy", (options: ScrollToOptions) => { page.scrollTop += options.top ?? 0; });
  t.mock.getter(window, "scrollY", () => page.scrollTop);
  function Profile() {
    const ref = useListRestoration("page:/@kai", null, () => undefined);
    return <div ref={ref}>Profile</div>;
  }
  window.history.replaceState({}, "", "/@kai");
  try {
    await act(async () => root.render(<Profile />));
    for (const explicit of [true, false]) {
      page.scrollTop = 224;
      captureLists();
      showProfileSection("#presales", "profile-link-presales");
      showProfileSection("#history");
      page.scrollTop = 10;
      const back = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
      if (explicit) showProfileSection("");
      else window.history.back();
      await back;
      await frame();
      assert.equal(page.scrollTop, explicit ? 10 : 224);
    }
    // Deep in a section: up to where Profile starts, 100 above the screen's edge here, and no further.
    const start = host.appendChild(document.createElement("div"));
    start.dataset.profileStart = "";
    start.getClientRects = () => [{}] as unknown as DOMRectList;
    for (const [top, expected] of [[-100, 400], [40, 500]] as const) {
      page.scrollTop = 500;
      start.getBoundingClientRect = () => ({ top }) as DOMRect;
      window.history.replaceState({}, "", "/@kai#presales");
      showProfileSection("");
      await frame();
      assert.equal(page.scrollTop, expected);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.history.replaceState({}, "", "/");
  }
});

test("parts that scroll by themselves go back to where each was left, and one gives its row's place to coins that came in above", () => {
  const board = document.body.appendChild(document.createElement("div"));
  board.innerHTML = `<div data-scrolls="board"><div data-scrolls="new"><i data-list-lane="new" data-list-row="a"></i></div><div data-scrolls="movers"></div></div>`;
  const [all, newest, movers] = board.querySelectorAll<HTMLElement>("[data-scrolls]");
  const row = board.querySelector<HTMLElement>("[data-list-row]")!;
  let above = 700;
  row.getBoundingClientRect = () => ({ top: above - newest!.scrollTop, bottom: above + 72 - newest!.scrollTop }) as DOMRect;
  assert.equal(positionOf(board).inner, undefined, "a page where nothing did saves nothing more");
  [all!.scrollLeft, newest!.scrollTop, movers!.scrollTop] = [300, 500, 90];
  const left = positionOf(board, row);
  assert.deepEqual(left.inner, { board: [0, 300], new: [500, 0], movers: [90, 0] });

  [all!.scrollLeft, newest!.scrollTop, movers!.scrollTop] = [0, 0, 40];
  above += 72;
  restorePosition(board, left);
  assert.deepEqual([all!.scrollLeft, newest!.scrollTop, movers!.scrollTop], [300, 572, 90]);
  assert.equal(document.documentElement.scrollTop, left.top, "the page itself stays");
  board.remove();
});

for (const strict of [false, true]) test(`a list one tab closes opens as it was left, and another page's starts fresh${strict ? ", under StrictMode" : ""}`, async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });
  const change: Record<string, (value: { view: string; query: string }) => void> = {};
  function List({ name }: { name: string }) {
    const [value, setValue] = useState({ view: "all", query: "" });
    change[name] = setValue;
    useListContent("profile:" + name, value, setValue, { restoreOnMount: true });
    return <span>{name}:{value.view}:{value.query}</span>;
  }
  const show = (name: string) => act(async () => root.render(strict ? <StrictMode><List name={name} key={name} /></StrictMode> : <List name={name} key={name} />));
  window.history.replaceState({ __NA: true }, "", "/@ana");

  await show("trades");
  await act(async () => change.trades!({ view: "sold", query: "moon" }));
  await show("calls");
  assert.equal(container.textContent, "calls:all:", "each tab has its own");
  await act(async () => change.calls!({ view: "wins", query: "" }));
  await show("trades");
  assert.equal(container.textContent, "trades:sold:moon");
  await show("calls");
  assert.equal(container.textContent, "calls:wins:");
  await show("trades");
  await act(async () => change.trades!({ view: "all", query: "" }));
  await show("calls");
  await show("trades");
  assert.equal(container.textContent, "trades:all:", "a cleared filter stays cleared");
  assert.equal(window.history.state.__NA, true);

  await act(async () => change.trades!({ view: "bought", query: "" }));
  window.history.pushState({}, "", "/@ben");
  await show("calls");
  assert.equal(savedListContent("profile:trades"), undefined, "a page left behind saves nothing on the next one");
  await show("trades");
  assert.equal(container.textContent, "trades:all:");
});

test("tabs with an address each keep their own filter for as long as the reader goes between them", async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });
  let type!: (value: string) => void;
  function Search({ name }: { name: string }) {
    const [value, setValue] = useState("");
    type = setValue;
    useListContent("vesting:" + name, value, setValue, { restoreOnMount: true });
    return <span>{name}:{value}</span>;
  }
  const show = (name: string) => act(async () => root.render(<Search name={name} key={name} />));
  const open = async (name: string, carry = true) => {
    const href = "/vesting?view=" + name;
    if (carry) carryLists(href);
    window.history.pushState({ __NA: true }, "", href);
    await show(name);
  };
  await open("receiving", false);
  await act(async () => type("moon"));
  await open("created");
  assert.equal(container.textContent, "created:");
  await act(async () => type("pico"));
  await open("receiving");
  assert.equal(container.textContent, "receiving:moon");
  await open("created");
  assert.equal(container.textContent, "created:pico");
  await open("receiving", false);
  assert.equal(container.textContent, "receiving:", "a link from elsewhere starts fresh");
});

test("a choice is saved while its page is open, so the browser's own Back and Forward find it", async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { container.remove(); window.history.replaceState(null, "", "/"); });
  let type!: (value: string) => void;
  function Search() {
    const [value, setValue] = useState("");
    type = setValue;
    useListContent("leaderboard", value, setValue, { restoreOnMount: true });
    return null;
  }
  window.history.pushState({}, "", "/leaderboard");
  await act(async () => root.render(<Search />));
  await act(async () => type("mira"));
  await waitFor(() => savedListContent("leaderboard") === "mira", "the search in the history entry");
  window.history.pushState({}, "", "/");
  await act(async () => root.unmount());
  assert.equal(savedListContent("leaderboard"), undefined);
});

test("browser Back right after a choice keeps it for Forward, and another wallet starts without it", async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const navigation = { currentEntry: { key: "vesting" } };
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    Reflect.deleteProperty(window, "navigation");
    window.history.replaceState(null, "", "/");
  });
  let choose!: (value: string) => void;
  function List({ wallet }: { wallet: string }) {
    const [value, setValue] = useState("receiving");
    choose = setValue;
    useListContent("vesting:" + wallet, value, setValue, { restoreOnMount: true });
    return <span>{value}</span>;
  }
  const show = (wallet: string | null) => act(async () => root.render(wallet && <List wallet={wallet} />));
  window.history.replaceState({}, "", "/vesting");
  await show("a");
  await act(async () => choose("created"));
  navigation.currentEntry = { key: "home" };
  window.history.replaceState({}, "", "/");
  await show(null);
  assert.equal(savedListContent("vesting:a"), undefined);
  navigation.currentEntry = { key: "vesting" };
  window.history.replaceState({}, "", "/vesting");
  await show("a");
  assert.equal(container.textContent, "created");
  await show("b");
  assert.equal(container.textContent, "receiving");
  await show("a");
  assert.equal(container.textContent, "created");
});

test("lists are saved in one history write, and a refused or needless one never stops the page", async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });
  function List({ name }: { name: string }) {
    const [value, setValue] = useState(name);
    useListContent(name, value, setValue, { restoreOnMount: true });
    return null;
  }
  window.history.replaceState({}, "", "/@ana");
  await act(async () => root.render(["trades", "calls", "orders"].map(name => <List key={name} name={name} />)));
  const write = t.mock.method(window.history, "replaceState");
  carryLists("/@ana/followers");
  assert.equal(write.mock.callCount(), 1);
  carryLists("/@ana/followers");
  assert.equal(write.mock.callCount(), 1);
  write.mock.mockImplementation(() => { throw new Error("SecurityError"); });
  assert.doesNotThrow(() => saveListContent("trades", "sold"));
  write.mock.restore();
});

test("a tab the reader gave up on hands its filters to no later visit", async t => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState(null, "", "/"); });
  function List({ name }: { name: string }) {
    const [value, setValue] = useState("");
    useListContent(name, value, setValue, { restoreOnMount: true });
    return <span>{value}</span>;
  }
  const show = (name: string) => act(async () => root.render(<List key={name} name={name} />));
  window.history.replaceState({}, "", "/@ana/followers");
  await show("followers");
  saveListContent("following", "moon");
  carryLists("/@ana/following");
  window.history.pushState({}, "", "/@ana");
  await show("trades");
  window.history.pushState({}, "", "/@ana/following");
  await show("following");
  assert.equal(container.textContent, "");
});
