import assert from "node:assert/strict";
import test, { afterEach } from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { feedItem, FIXTURE_NOW } from "../../../../../test/fixtures/social/feed-fixtures.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { HomeCoinView } from "../home-coin-view.ts";

const { document, window } = installTestDom();
Object.assign(document, { oninput: null });
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SocialViewerProvider } = await import("../../SignInGate");
const { HeaderExtrasProvider, usePublishHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { DEFAULT_HOTKEYS } = await import("#web/components/blast-ui/blocks/home/desktop/hotkeys.ts");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeSearch } = await import("./HomeSearch.tsx");
const { trendingPageOptions } = await import("../use-trending-page.ts");

const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
const id = (n: number) => `0x${String(n).padStart(64, "0")}`;
const homeCoin = (symbol: string, n: number): HomeCoinView => ({
  key: symbol, href: `/coin/${symbol}`, symbol, name: symbol, address: `${id(n)}::coin::COIN`, logo: null, kind: "bonding",
  progress: 40, priceUsd: "0.001", marketCap: "$52.1K", holders: null, change: null, age: "2m", young: false, links: {}, hot: false, verified: false,
  changePeriod: "24 hours", changeMissing: "no-baseline",
});
const found = (symbol: string, n: number) => ({ coin_type: `${id(n)}::coin::COIN`, launch_id: id(n), name: symbol, symbol, decimals: 9, presale_id: null, icon_url: null, usd_price: null });

const realFetch = globalThis.fetch;
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  globalThis.fetch = realFetch;
});

/** Types "cat", lights CATNIP (Home's second match), presses Enter, then lands the coins answer. Returns the links opened. */
async function heldEnter(answer: readonly object[]): Promise<string[]> {
  let asked = false;
  let land = () => {};
  const landed = new Promise<void>((resolve) => { land = resolve; });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/trades/coins")) {
      asked = true;
      await landed;
      return Response.json({ coins: answer, next_cursor: null });
    }
    if (url.includes("/search")) return Response.json({ query: "cat", presales: [], people: [], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } });
    return Response.json({}, { status: 503 });
  }) as typeof fetch;

  const queries = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  const opened: string[] = [];
  const record = (event: Event) => {
    const link = (event.target as HTMLElement).closest("a");
    if (link) opened.push(link.getAttribute("href")!);
    event.preventDefault();
  };
  document.addEventListener("click", record, true);
  close = async () => {
    document.removeEventListener("click", record, true);
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  };
  await act(async () => root.render(withQueryClient(queries,
    <AppRouterContext value={router}><SocialViewerProvider callsign={null} signedIn={false}>
      <HomeSearch external={{ opener: null, onClosed: () => undefined }} coins={() => [homeCoin("CAT", 1), homeCoin("CATNIP", 2)]} nowMs={0} />
    </SocialViewerProvider></AppRouterContext>)));
  const field = await waitFor(() => document.querySelector<HTMLInputElement>("input[role=combobox]"), "the search field");
  const rows = () => [...document.querySelectorAll("[role=option]")].map((row) => row.textContent ?? "");
  const press = (key: string, repeat = false) => act(async () => { field.dispatchEvent(new window.KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true })); });
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, "cat");
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await press("ArrowDown");
  await press("Enter");
  assert.deepEqual(opened, [], "Enter waits for the answer");
  // The pointer crosses the first row meanwhile: that must not move what Enter was pressed on.
  await act(async () => {
    for (const type of ["pointermove", "mousemove", "mouseover"]) {
      document.querySelector("[role=option]")!.dispatchEvent(new window.MouseEvent(type, { bubbles: true }));
    }
  });
  assert.equal(document.querySelector('[role=option][aria-selected="true"]')?.getAttribute("href"), "/coin/CAT");
  await press("Enter", true);
  await waitFor(() => asked, "the coins read");
  await act(async () => land());
  // Opening a row closes the panel, and its rows go with it.
  await waitFor(() => opened.length || rows().some((row) => row.includes("CATX3")), "the answer");
  return opened;
}

test("Enter held for a row opens that row, wherever the answer puts it", async () => {
  assert.deepEqual(await heldEnter([found("CATX3", 3)]), ["/coin/CATNIP"]);
});

test("Enter held for a row the answer pushes out opens nothing", async () => {
  assert.deepEqual(await heldEnter([3, 4, 5, 6].map((n) => found(`CATX${n}`, n))), []);
});

test("without Trending the panel never offers the screen's own coins as it, and a failed read can be asked again", async () => {
  const key = trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey;
  const empty = { coins: [], total: 0, page: 1, pages: 1, next_cursor: null, clock_ms: 1, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  for (const answer of ["pending", "empty", "failed"] as const) {
    let asked = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (!/\/home\?/.test(String(input instanceof Request ? input.url : input))) return Response.json({}, { status: 503 });
      asked += 1;
      return answer === "pending" ? new Promise(() => {}) : Response.json({}, { status: 400 });
    }) as typeof fetch;
    const queries = createTestQueryClient({ queries: { gcTime: 60_000, retry: false } });
    if (answer === "empty") queries.setQueryData(key, empty as unknown as HomeCoinsPage);
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    close = async () => {
      await act(async () => root.unmount());
      container.remove();
      queries.clear();
    };
    const draw = (open: boolean) => act(async () => root.render(withQueryClient(queries,
      <AppRouterContext value={router}><SocialViewerProvider callsign={null} signedIn={false}>
        <HomeSearch key={String(open)} {...(open && { external: { opener: null, onClosed: () => undefined } })} coins={() => [homeCoin("DEAD", 1)]} nowMs={0} />
      </SocialViewerProvider></AppRouterContext>)));
    if (answer !== "empty") {
      await draw(false);
      assert.equal(queries.getQueryState(key), undefined, "a closed Search leaves the Top 10's streamed seed its place");
    }
    await draw(true);
    if (answer === "failed") {
      const retry = await waitFor(() => [...document.querySelectorAll("button")].find((button) => button.textContent === "Try again"), "the retry");
      assert.match(document.body.textContent ?? "", /Trending couldn’t load/);
      const before = asked;
      await act(async () => retry.click());
      await waitFor(() => asked > before, "a second read");
    }
    assert.ok(![...document.querySelectorAll("[role=option]")].some((option) => option.textContent?.includes("DEAD")), `${answer}: a Launches coin is not Trending`);
    await close();
    close = undefined;
  }
});

test("a closed Search asks for no coins, however often Home's figures change", async () => {
  globalThis.fetch = (async () => Response.json({}, { status: 503 })) as typeof fetch;
  const queries = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  close = async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  };
  let asked = 0;
  /** A live figure on Home: the screen hands over a new way to read its coins. */
  const news = () => act(async () => root.render(withQueryClient(queries,
    <AppRouterContext value={router}><SocialViewerProvider callsign={null} signedIn={false}>
      <HomeSearch coins={() => { asked += 1; return [homeCoin("CAT", 1)]; }} nowMs={0} />
    </SocialViewerProvider></AppRouterContext>)));
  await news();
  await news();
  assert.equal(asked, 0, "not opened yet");
  await act(async () => document.querySelector<HTMLButtonElement>("[data-home-search-trigger]")!.click());
  const field = await waitFor(() => document.querySelector<HTMLInputElement>("input[role=combobox]"), "the search field");
  const open = asked;
  await news();
  assert.ok(asked > open, "open, each change is read");
  await act(async () => { field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  const closed = asked;
  await news();
  await news();
  assert.equal(asked, closed, "closed again");
});

test("Hot is the day's Trending order on every screen, not the lanes the screen itself lists", async () => {
  globalThis.fetch = (async () => Response.json({}, { status: 503 })) as typeof fetch;
  const queries = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const traded = (symbol: string, n: number) => ({
    ...found(symbol, n), launch_id: null, venue: "cetus", lifecycle: "migrated", curve: null, sale: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    price_as_of_ms: 0, change_24h_bps: 120, fdv_usd: null, holders: null, holders_as_of_ms: null, launched_ms: null, spark: [], live_inputs: null,
    activity: { scope: "pool", window: "24h", from_ms: 0, to_ms: 1, latest_ms: 1, events: 3, buyers: 2, sellers: 1, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
  });
  queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, {
    coins: [traded("LOFI", 7), traded("CATNIP", 2)], total: 2, page: 1, pages: 1, next_cursor: null, clock_ms: 1, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 },
  } as unknown as HomeCoinsPage);
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  close = async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  };
  await act(async () => root.render(withQueryClient(queries,
    <AppRouterContext value={router}><SocialViewerProvider callsign={null} signedIn={false}>
      <HomeSearch external={{ opener: null, onClosed: () => undefined }} coins={() => [homeCoin("DEAD", 1), homeCoin("CATNIP", 2)]} nowMs={0} />
    </SocialViewerProvider></AppRouterContext>)));
  const cards = await waitFor(() => {
    const options = [...document.querySelectorAll("[role=option]")].map((option) => option.textContent ?? "");
    return options.length ? options : null;
  }, "the Hot cards");
  assert.match(cards[0]!, /LOFI/);
  assert.match(cards[1]!, /CATNIP.*\$52\.1K/, "a coin the screen lists keeps its live figures");
  assert.ok(!cards.some((card) => card.includes("DEAD")), "a coin only the lanes list is not Hot");
});

test("Theses lists the posts someone wrote on, with their words, and leaves plain trades out", async () => {
  const asOf = { checkpoint: 40_000, timestamp_ms: FIXTURE_NOW, lag_ms: 1_000 };
  const text = "The maker never sold one coin.";
  const items = [
    feedItem({ entry_id: "a:5000:1:0:0", why: null }),
    feedItem({ entry_id: "a:4999:1:0:0", why: { why_id: "00000000-0000-4000-8000-000000000001", text } }),
  ];
  globalThis.fetch = (async (input: RequestInfo | URL) => String(input instanceof Request ? input.url : input).includes("/social/feed")
    ? Response.json({ items, next_cursor: null, as_of: asOf })
    : Response.json({}, { status: 503 })) as typeof fetch;
  const queries = createTestQueryClient({ queries: { gcTime: 60_000, retry: false } });
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  close = async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  };
  await act(async () => root.render(withQueryClient(queries,
    <AppRouterContext value={router}><SocialViewerProvider callsign={null} signedIn={false}>
      <HomeSearch external={{ opener: null, onClosed: () => undefined }} coins={() => []} nowMs={FIXTURE_NOW} />
    </SocialViewerProvider></AppRouterContext>)));
  const theses = await waitFor(() => [...document.querySelectorAll("[role=group]")].find((group) => group.textContent?.startsWith("Theses")), "the Theses group");
  const rows = theses.querySelectorAll("[role=option]");
  assert.equal(rows.length, 1);
  assert.ok(rows[0]!.textContent?.includes(text));
  assert.ok(rows[0]!.getAttribute("aria-label")?.includes(text));
});

/** On 2026-12-23 only the header's Search led to Hotkeys; the same Search opened from the left menu had no such entry. */
test("Search leads to Hotkeys from the header and from the left menu", async () => {
  globalThis.fetch = (async () => Response.json({}, { status: 503 })) as typeof fetch;
  let opened = 0;
  const onHotkeys = () => { opened += 1; };
  function HomeKeys() {
    usePublishHeaderExtras({ buy: null, railKeys: DEFAULT_HOTKEYS.actions, onHotkeys });
    return null;
  }
  const settings = { onHotkeys, onDisplay: () => undefined };
  for (const from of ["header", "left menu"] as const) {
    const queries = createTestQueryClient({ queries: { gcTime: 60_000, retry: false } });
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    close = async () => {
      await act(async () => root.unmount());
      container.remove();
      queries.clear();
    };
    await act(async () => root.render(withQueryClient(queries,
      <AppRouterContext value={router}><SocialViewerProvider callsign={null} signedIn={false}>
        <HeaderExtrasProvider settings={from === "header" ? undefined : settings}>
          {from === "header" && <HomeKeys />}
          <HomeSearch {...(from === "left menu" && { external: { opener: null, onClosed: () => undefined } })} coins={() => []} nowMs={0} />
        </HeaderExtrasProvider>
      </SocialViewerProvider></AppRouterContext>)));
    if (from === "header") await act(async () => document.querySelector<HTMLButtonElement>("[data-home-search-trigger]")!.click());
    const entry = await waitFor(() => [...document.querySelectorAll("button")].find((button) => button.textContent === "Hotkeys"), `the entry from the ${from}`);
    // Only Home hears the key, so only Home's Search names it.
    assert.equal(entry.getAttribute("aria-keyshortcuts"), from === "header" ? DEFAULT_HOTKEYS.actions.help : null);
    const before = opened;
    await act(async () => entry.click());
    await waitFor(() => opened === before + 1, `Hotkeys, once Search has closed, from the ${from}`);
    assert.equal(document.querySelector("[role=combobox]"), null);
    await close();
    close = undefined;
  }
});
