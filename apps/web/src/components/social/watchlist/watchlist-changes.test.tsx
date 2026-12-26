import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import type { SocialPriceHistory } from "@blast/core/modules/social/contracts/prices.ts";

import { FIXTURE_NOW, fixtureDetail, fixtureSummaries } from "../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { WatchlistRow } from "./watchlist-model";
installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { FollowCoin } = await import("./FollowCoin.tsx");
const { SaleView } = await import("#web/components/presale-pages/SaleView.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { FollowingList, FollowingPresales } = await import("./FollowingPresales.tsx");
const { useWatchedChanges } = await import("./watched-changes.ts");
const { WatchlistProvider, useWatchStar } = await import("./Watchlist.tsx");

const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const coin = (n: number, symbol: string, price: string): WatchlistRow => ({
  presale_id: id(n), name: symbol, symbol, icon_url: "", phase: "trading", start_ms: 0, end_ms: 0, fill_pct: 100, multiple: 4.2, price_usd: price,
});
const price = (n: number, change: number | null): SocialPriceHistory => ({
  presale_id: id(n), coin_type: `0x${n}::c::C`, tier: "5m", from_ms: 0, points: [], price_usd: "1", price_24h_usd: null, change_24h_bps: change, day_open_usd: null, day_open_ms: null,
});
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };

const NOW = Date.now();

function Followed({ rows }: Readonly<{ rows: readonly WatchlistRow[] }>) {
  return <FollowingList changes={useWatchedChanges(rows)} items={rows} nowMs={NOW} status="ready" />;
}

/** The list of the given rows, the prices read answered by `answer` (its first call's path recorded). */
async function mount(t: TestContext, answer: () => Promise<Response>, rows = [coin(1, "CETUS", "0.0951"), coin(2, "NAVX", "0.0412"), coin(3, "QUIET", "0.5")]) {
  const client = createTestQueryClient();
  const asked: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    asked.push(String(input));
    return answer();
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
    globalThis.fetch = originalFetch;
  });
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
    <Followed rows={rows} />
  </AppRouterContext></QueryProvider>));
  /** Each row's price, then its change: its tone and text, a skeleton while it reads, nothing without one. */
  const values = () => [...container.querySelectorAll("[data-item-index]")].map((row) => [
    row.querySelector(".value")?.textContent,
    ...[...row.querySelectorAll(".note")].filter((note) => note.textContent).map((note) =>
      note.querySelector(".text") ? "skeleton" : `${note.getAttribute("data-tone")}:${note.textContent}`),
  ]);
  const waitForPrices = () => waitFor(
    () => values().every((row) => !row.includes("skeleton")),
    "watchlist price rows to leave their loading state",
  );
  return { asked, values, container, waitForPrices };
}

test("the followed coins read their 24h change once: a skeleton while it reads, then up, down, or nothing without one", async (t) => {
  let release: (response: Response) => void = () => undefined;
  const { asked, values, waitForPrices } = await mount(t, () => new Promise((resolve) => (release = resolve)));
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /^\/api\/social\/prices\?/);
  assert.deepEqual(new URL(asked[0]!, "https://blast.test").searchParams.getAll("presale"), [id(1), id(2), id(3)]);
  assert.deepEqual(values(), [["$0.0951", "skeleton"], ["$0.0412", "skeleton"], ["$0.5", "skeleton"]]);
  await act(async () => {
    release(Response.json({ window: "24h", clock_ms: 0, prices: [price(1, 571), price(2, -305), price(3, null)], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } }));
  });
  await waitForPrices();
  assert.deepEqual(values(), [["$0.0951", "up:+5.71%"], ["$0.0412", "down:−3.05%"], ["$0.5"]]);
});

test("a failed prices read leaves each coin row's price alone, with no change line", async (t) => {
  const { values, waitForPrices } = await mount(t, async () => new Response(null, { status: 503 }));
  await waitForPrices();
  assert.deepEqual(values(), [["$0.0951"], ["$0.0412"], ["$0.5"]]);
});

test("an open sale's row counts its time left down on its own", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const sale: WatchlistRow = { ...coin(1, "OPENS", "0"), phase: "open", price_usd: null, multiple: null, end_ms: 1_090_000, fill_pct: 73 };
  const { container } = await mount(t, async () => new Response(null, { status: 503 }), [sale]);
  assert.match(container.textContent!, /73%.*1m 30s left/);
  await act(async () => { t.mock.timers.tick(5_000); });
  assert.match(container.textContent!, /73%.*1m 25s left/);
});

test("unfollowing a presale followed with the older button removes it from the Following list", async (t) => {
  const presale = fixtureSummaries().find((sale) => sale.phase === "open")!;
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });

  let saved = true;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://blast.test");
    if (url.pathname === "/api/social/me/watchlist/keys") {
      return Response.json({ keys: saved ? [presale.presale_id] : [] });
    }
    if (url.pathname === `/api/social/me/watchlist/${presale.presale_id}` && init?.method === "DELETE") {
      saved = false;
      return new Response(null, { status: 204 });
    }
    assert.equal(url.pathname, "/api/social/me/watchlist");
    reads++;
    // The page lists an older follow only when asked; the DELETE above takes either kind away.
    const items = saved && url.searchParams.get("include") === "follows"
      ? [{ presale, added_ms: 1, starred: false, followed: true }]
      : [];
    return Response.json({ items, total: items.length, next_cursor: null, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } });
  });

  function Star() {
    const star = useWatchStar(presale);
    return <ButtonBase aria-pressed={star.on} onClick={star.toggle}>Save presale</ButtonBase>;
  }

  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
    <WatchlistProvider getAccessToken={async () => "test-token"} signedIn viewerKey="test">
      <Star />
      <FollowingPresales nowMs={0} />
    </WatchlistProvider>
  </AppRouterContext></QueryProvider>));

  const row = () => container.querySelector(`[data-slot="data-list"] a[href*="${presale.presale_id}"]`);
  const star = await waitFor(() => container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]'), "the saved star", 1_000);
  await waitFor(row, "the saved presale row", 1_000);
  await act(async () => star.click());
  assert.equal(saved, false);
  assert.equal(star.getAttribute("aria-pressed"), "false");
  assert.equal(reads, 2);
  assert.equal(Boolean(row()), false, "the unsaved presale should leave the list");
  assert.match(container.textContent ?? "", /No followed presales/);
});

test("while the session is still being read the list waits: it never says a trader follows nothing", async (t) => {
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const refresh = t.mock.fn();
  const card = async (viewer: { sessionPending?: boolean; signedIn: boolean }, status: "loading" | "error" | "signed_out") => {
    await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
      <SocialAccountContext value={{ status, account: null, sessionStatus: "authenticated", refresh }}>
        <SocialViewerProvider {...viewer}><FollowingPresales nowMs={0} /></SocialViewerProvider>
      </SocialAccountContext>
    </AppRouterContext></QueryProvider>));
    return container.querySelector('[data-slot="data-list"]')!;
  };
  const waiting = await card({ sessionPending: true, signedIn: false }, "loading");
  assert.ok(waiting.querySelector('[aria-label="Loading followed presales"]'));
  assert.doesNotMatch(waiting.textContent ?? "", /No followed presales/);
  const failed = await card({ signedIn: true }, "error");
  assert.doesNotMatch(failed.textContent ?? "", /No followed presales/);
  await act(async () => failed.querySelector("button")!.click());
  assert.equal(refresh.mock.callCount(), 1, "the account is what could not be read");
  assert.match((await card({ signedIn: false }, "signed_out")).textContent ?? "", /No followed presales/);
});

test("Follow coin retries a failed read, updates immediately, rolls back and clears across accounts", async (t) => {
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const key = `${id(4)}::c::C`;
  const write = Promise.withResolvers<void>();
  let reads = 0;
  let writes = 0;
  const view = (viewer: string) => <QueryProvider client={client}><AppRouterContext value={router}>
    <WatchlistProvider signedIn viewerKey={viewer} calls={{
      keys: async () => ++reads === 1 ? { status: "error" }
        : { status: "ok", httpStatus: 200, body: { keys: [] } },
      page: async () => assert.fail("the header needs keys only"),
      set: async (_options, coinKey, on) => {
        assert.equal(coinKey, key);
        assert.equal(on, true);
        if (++writes === 1) {
          await write.promise;
          return { status: "error" };
        }
        return { status: "ok", body: null, httpStatus: 204 };
      },
    }}>
      <FollowCoin coinType={key} symbol="C" quoteType={CREATE_SUI_QUOTE_TYPE} />
    </WatchlistProvider>
  </AppRouterContext></QueryProvider>;
  await act(async () => root.render(view("first")));
  const button = () => container.querySelector("button")!;
  assert.equal(button().getAttribute("aria-label"), "Followed coins couldn’t load. Try again");
  await act(async () => button().click());
  assert.equal(writes, 0);
  assert.equal(button().getAttribute("aria-label"), "Follow $C");
  await act(async () => button().click());
  assert.equal(button().getAttribute("aria-label"), "Unfollow $C");
  await act(async () => button().click());
  assert.equal(writes, 1, "a second press waits for the first save");
  assert.equal(button().disabled, false, "the keyboard focus stays on the icon while it saves");
  await act(async () => write.resolve());
  assert.equal(button().getAttribute("aria-label"), "Follow $C");
  await act(async () => button().click());
  assert.equal(button().getAttribute("aria-label"), "Unfollow $C");
  await act(async () => root.render(view("second")));
  assert.equal(button().getAttribute("aria-label"), "Follow $C");
  assert.equal(reads, 3);
});

test("a sibling tab receives only a refresh hint and checks its own account", async (t) => {
  const hints: unknown[] = [];
  class Channel {
    static open = new Set<Channel>();
    onmessage?: () => void;
    constructor() { Channel.open.add(this); }
    close() { Channel.open.delete(this); }
    postMessage(hint: unknown) {
      hints.push(hint);
      for (const other of Channel.open) if (other !== this) other.onmessage?.();
    }
  }
  const previous = Object.getOwnPropertyDescriptor(window, "BroadcastChannel");
  Object.defineProperty(window, "BroadcastChannel", { configurable: true, value: Channel });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    if (previous) Object.defineProperty(window, "BroadcastChannel", previous);
    else Reflect.deleteProperty(window, "BroadcastChannel");
    client.clear();
  });
  const key = `${id(4)}::c::C`;
  let saved = false;
  const reads: string[] = [];
  const view = (viewer: string) => <WatchlistProvider signedIn key={viewer} viewerKey={viewer} calls={{
    keys: async () => {
      reads.push(viewer);
      return { status: "ok", httpStatus: 200, body: { keys: saved && viewer !== "other" ? [key] : [] } };
    },
    page: async () => assert.fail("the header needs keys only"),
    set: async () => {
      saved = true;
      return { status: "ok", body: null, httpStatus: 204 };
    },
  }}>
    <FollowCoin coinType={key} symbol="C" quoteType={CREATE_SUI_QUOTE_TYPE} />
  </WatchlistProvider>;
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
    {["first", "same", "other"].map(view)}
  </AppRouterContext></QueryProvider>));
  await act(async () => container.querySelector("button")!.click());
  assert.deepEqual(hints, ["refresh"]);
  assert.deepEqual(reads, ["first", "same", "other", "same", "other"]);
  assert.deepEqual([...container.querySelectorAll("button")].map(button => button.getAttribute("aria-label")), ["Unfollow $C", "Unfollow $C", "Follow $C"]);
});

test("a test-money coin offers only to unfollow one followed before", async (t) => {
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const [saved, other] = [`${id(4)}::c::C`, `${id(5)}::d::D`];
  const written: unknown[] = [];
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
    <WatchlistProvider signedIn viewerKey="first" calls={{
      keys: async () => ({ status: "ok", httpStatus: 200, body: { keys: [saved] } }),
      page: async () => assert.fail("the header needs keys only"),
      set: async (_options, coinKey, on) => { written.push([coinKey, on]); return { status: "ok", body: null, httpStatus: 204 }; },
    }}>
      <FollowCoin coinType={saved} symbol="C" quoteType={CREATE_TEST_SUI_QUOTE_TYPE} />
      <FollowCoin coinType={other} symbol="D" quoteType={CREATE_TEST_SUI_QUOTE_TYPE} />
    </WatchlistProvider>
  </AppRouterContext></QueryProvider>));
  assert.deepEqual([...container.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")), ["Unfollow $C"]);
  await act(async () => container.querySelector("button")!.click());
  assert.deepEqual(written, [[saved, false]]);
  assert.equal(container.querySelector("button"), null);
});

test("a coin that began as a presale is saved under its presale", async (t) => {
  const detail = fixtureDetail("kstl");
  const sale = detail.presale;
  const client = createTestQueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const saves: [string, boolean][] = [];
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}>
    <WatchlistProvider signedIn viewerKey="holder" calls={{
      keys: async () => ({ status: "ok", httpStatus: 200, body: { keys: [] } }),
      page: async () => assert.fail("the header needs keys only"),
      set: async (_options, key, on) => {
        saves.push([key, on]);
        return { status: "ok", body: null, httpStatus: 204 };
      },
    }}>
      <SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />
    </WatchlistProvider>
  </AppRouterContext></QueryProvider>));
  const button = container.querySelector('button[aria-label^="Follow $"]') as HTMLButtonElement;
  assert.equal(button.getAttribute("aria-label"), "Follow $KSTL");
  await act(async () => button.click());
  assert.equal(button.getAttribute("aria-label"), "Unfollow $KSTL");
  await act(async () => button.click());
  assert.equal(button.getAttribute("aria-label"), "Follow $KSTL");
  assert.deepEqual(saves, [[sale.presale_id, true], [sale.presale_id, false]]);
});
