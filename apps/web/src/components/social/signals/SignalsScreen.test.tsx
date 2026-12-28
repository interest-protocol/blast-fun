import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import type { SocialRewardsPage } from "@blast/core/web/contracts/rewards.ts";
import type { SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { PRESET_DEFAULT_PREFS } = await import("#web/components/blast-ui/preset-prefs.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge.tsx");
const { walletIdentityScope } = await import("../queries.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { UnreadNotificationsProvider, useUnreadNotificationsState } = await import("../notifications/use-unread-notifications.tsx");
const { COINS, EMPTY, HOUR, NOW, note, trade } = await import("./signals.example-data.ts");
const { SignalsScreen } = await import("./SignalsScreen.tsx");

const ME: SocialMeAccount = {
  account_id: "me", kind: "new", callsign: "jose", display_name: null, avatar_url: null, x_handle: null, verified: false,
  onboarding: { shown: true, completed: true }, privacy: "public", sharing_since_ms: null, wallets: [],
};
const FERRO = trade("buy", COINS.FERRO, [{ who: "mira", trades: 12, usd: "640", isNew: true }, { who: "cussy", trades: 3, usd: "180" }]);
const CUSTARD = trade("buy", COINS.CUSTARD, [{ who: "kai", usd: "15", ago: 2 * HOUR }]);
const FIRST: SocialSignals = { ...EMPTY, from_ms: NOW - HOUR, read_through: "90", trades: [FERRO, CUSTARD] };

/** A holder reward paid an hour ago. */
const SALE = `0x${"9".repeat(64)}`;
const EARNED: SocialRewardsPage = {
  coins: [{ presale_id: SALE, name: "Custard", symbol: "CUSTARD", icon_url: "", sale_decimals: 6, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, rounds: 1, payouts: 1, received: { meme: "0", quote: "1000000000" }, last_payout_ms: NOW - HOUR, waiting: null }],
  payouts: [{ presale_id: SALE, round_id: `0x${"8".repeat(64)}`, round_number: "0", meme_amount: "0", quote_amount: "1000000000", digest: "D".repeat(43), timestamp_ms: NOW - HOUR, relayed_by: `0x${"7".repeat(64)}`, self_claimed: false }],
  next_cursor: null,
};
/** An invite payment, which the bell carries. */
const PAID = note(80, { kind: "funded", title: "We contributed your share", sub: "1.74 USDC", href: "/invites", coin: null });

const WALLET = { address: null, signer: "privy", fee: "sponsored", coins: null, as_of_ms: NOW };

/** SUI at $0.57. */
const SUI_PRICE = {
  window: "1h", clock_ms: NOW, as_of: { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 },
  prices: [{ presale_id: null, coin_type: `0x${"2".padStart(64, "0")}::sui::SUI`, tier: "5m", from_ms: NOW - HOUR, points: [], price_usd: "0.57", price_24h_usd: null, change_24h_bps: null, day_open_ms: null, day_open_usd: null }],
};

test.beforeEach(() => localStorage.clear());

type Answer = Response | (() => Response | Promise<Response>);

/** The page of an account without a wallet: `pages` answers the signals read by its cursor, or by "cursor:list". With `wallet` it reads which one: an earlier answer is cached, and the read after it failed. `also` answers other reads by their path. */
async function open(t: TestContext, pages: Record<string, SocialSignals | Answer>, { signedIn = true, rewards, wallet, also = {} }: Readonly<{ signedIn?: boolean; rewards?: () => Response | Promise<Response>; wallet?: () => Response; also?: Readonly<Record<string, () => Response | Promise<Response>>> }> = {}) {
  t.mock.method(Date, "now", () => NOW);
  const calls: { method: string; path: string; body: unknown }[] = [];
  let count = 1;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://blast.test");
    const path = url.pathname + url.search;
    if (url.pathname.startsWith("/api/social/me/signals") || url.pathname.startsWith("/api/social/me/notifications")) {
      calls.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : null });
    }
    if (url.pathname === "/api/social/me/signals") {
      const cursor = url.searchParams.get("cursor") ?? "";
      const page = (pages[`${cursor}:${url.searchParams.get("list")}`] ?? pages[cursor])!;
      if (typeof page === "function") return page();
      return page instanceof Response ? page : Response.json(page);
    }
    if (url.pathname === "/api/social/me/rewards" && rewards) return rewards();
    if (url.pathname === "/api/social/me/wallet" && wallet) return wallet();
    const other = also[url.pathname];
    if (other) return other();
    if (url.pathname.endsWith("/notifications/read")) count = 0;
    if (url.pathname.startsWith("/api/social/me/notifications")) return Response.json({ unread_count: count });
    return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  window.scrollTo = () => undefined;
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  if (wallet) {
    const queryKey = queryKeys.me.walletIdentity(walletIdentityScope({ callsign: "jose" }));
    client.setQueryData(queryKey, WALLET, { updatedAt: NOW - HOUR });
    await client.prefetchQuery({ queryKey, queryFn: () => Promise.reject(new Error("down")), retry: false });
  }
  const claimPath = Object.assign(async () => ({ status: "confirmed" as const, digest: "" }), { requiresWallet: wallet !== undefined });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const token = async () => "token";
  function Session() {
    const unread = useUnreadNotificationsState({ accountId: signedIn ? "me" : null, getAccessToken: token });
    return <UnreadNotificationsProvider value={unread}><SignalsScreen /></UnreadNotificationsProvider>;
  }
  const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined, back: () => undefined, forward: () => undefined, refresh: () => undefined } as never;
  await act(async () => {
    root.render(withQueryClient(client,
      <AppRouterContext value={router}><PathnameContext value="/notifications">
        <SocialViewerProvider callsign={signedIn ? "jose" : null} getAccessToken={token} signedIn={signedIn}>
          <SocialAccountContext value={signedIn ? { status: "ready", account: ME, refresh: () => undefined } : { status: "signed_out", account: null, refresh: () => undefined }}>
            <ToastProvider><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><FeedOverlaysProvider value={{ claimPath }}><Session /></FeedOverlaysProvider></PresetPrefsProvider></ToastProvider>
          </SocialAccountContext>
        </SocialViewerProvider>
      </PathnameContext></AppRouterContext>));
  });
  const leave = async () => {
    await act(async () => { root.unmount(); });
    client.clear();
    container.remove();
  };
  t.after(leave);
  /** The switch over the page. */
  const kind = async (name: string) => {
    await act(async () => { [...container.querySelectorAll<HTMLElement>('[role="radio"]')].find(({ textContent }) => textContent === name)!.click(); });
  };
  const reading = () => client.getQueryCache().findAll({ fetchStatus: "fetching" }).map(({ queryKey }) => queryKey);
  const rows = (label: string) => [...container.querySelector(`section[aria-label="${label}"]`)?.querySelectorAll("[data-item-index]") ?? []].map(row => row.textContent);
  const press = async (name: string) => {
    const button = [...container.querySelectorAll<HTMLElement>("button")].find(element => (element.getAttribute("aria-label") ?? element.textContent)?.endsWith(name));
    assert.ok(button, `${name} is on the page`);
    await act(async () => { button.click(); });
  };
  /** The rows of a group once there are this many. The page opens within 1.5 s, whatever the other reads do. */
  const shows = (label: string, count: number) => waitFor(() => rows(label).length === count && rows(label), `${count} rows under ${label}`);
  /** The bell hears of a newer one. */
  const rings = (id: string) => act(async () => { client.setQueryData(queryKeys.me.notifications.arrivals(), { unread_count: 1, newest_unread_id: id }); });
  return { calls, container, rows, press, shows, rings, leave, kind, reading };
}

test("the page shows one line a coin, a person's own share, and marks what it showed as seen once", async (t) => {
  const page = await open(t, { "": FIRST });
  assert.match((await page.shows("Buys", 2))[0]!, /FERRO.*15 buys.*\$820/);
  await page.press("Cussy");
  assert.match((await page.shows("Buys", 1))[0]!, /FERRO.*3 buys.*\$180/);
  const writes = page.calls.filter(({ method }) => method === "POST");
  assert.deepEqual(writes, [{ method: "POST", path: "/api/social/me/notifications/read?curves=1&signals=1", body: { through: "90" } }]);
});

test("the change since a buy keeps its line while the coin's price is on its way, so the amount stays put", async (t) => {
  const page = await open(t, { "": FIRST }, { also: { "/api/social/prices": () => new Promise(() => undefined) } });
  for (const row of await page.shows("Buys", 2)) assert.match(row!, /\$[\d,.]+\u2007{4}/);
});

test("a new signal waits behind a button: no row moves, and it stays unread, until the reader asks", async (t) => {
  let live = FIRST;
  const page = await open(t, { "": () => Response.json(live) });
  const before = await page.shows("Buys", 2);
  live = { ...FIRST, read_through: "95", trades: [trade("buy", COINS.NOVA, [{ who: "mira", usd: "50", ago: 0, isNew: true }]), ...FIRST.trades] };
  await page.rings("95");
  await waitFor(() => page.container.textContent!.includes("Show 1 new"), "the button for what is new");
  assert.deepEqual(page.rows("Buys"), before);
  const read = () => page.calls.flatMap(({ method, body }) => method === "POST" ? [(body as { through: string }).through] : []);
  assert.deepEqual(read(), ["90"]);
  live = { ...live, read_through: "97", trades: [trade("buy", COINS.PUFF, [{ who: "kai", usd: "40", ago: 0, isNew: true }]), ...live.trades] };
  await page.rings("97");
  await waitFor(() => page.container.textContent!.includes("Show 2 new"), "both that wait");
  await page.press("Show 2 new");
  assert.match((await page.shows("Buys", 3))[0]!, /PUFF/);
  assert.deepEqual(read(), ["90", "97"]);
});

test("what the reader earned before the page opened fills the place kept for it, and is never called new", async (t) => {
  let answer!: (response: Response) => void;
  const page = await open(t, { "": { ...FIRST, payouts: [PAID] } }, { rewards: () => new Promise(resolve => { answer = resolve; }) });
  const before = await page.shows("Buys", 2);
  assert.equal(page.container.querySelectorAll('[data-group="you"] .k-sk-visual').length, 1);
  // The payment of the bell waits there too, so nothing is seen yet.
  const seen = () => page.calls.filter(({ method }) => method === "POST").length;
  assert.equal(seen(), 0);
  await act(async () => { answer(Response.json(EARNED)); });
  assert.match((await page.shows("You", 2)).join(), /You got paid.*CUSTARD/);
  await waitFor(() => seen() === 1, "the page marked as seen");
  assert.deepEqual(page.rows("Buys"), before);
  assert.doesNotMatch(page.container.textContent!, /Show \d+ new/);
});

test("You says that a part of it couldn’t load, and a retry brings it in as history", async (t) => {
  let up = false;
  const page = await open(t, { "": { ...FIRST, payouts: [PAID] } }, { rewards: () => up ? Response.json(EARNED) : Response.json({ error: { code: "bad_request" } }, { status: 400 }) });
  await page.shows("You", 1);
  assert.match(page.container.querySelector('[data-group="you"]')!.textContent!, /Some payouts and orders couldn’t load/);
  up = true;
  await page.press("Try again");
  await page.shows("You", 2);
  assert.doesNotMatch(page.container.textContent!, /couldn’t load|Show \d+ new/);
});

test("Try again drops a read that hangs and asks anew", async (t) => {
  // The ten seconds You waits pass at once.
  const wait = window.setTimeout.bind(window);
  t.mock.method(window, "setTimeout", (run: () => void, ms?: number) => wait(run, ms === 10_000 ? 1 : ms));
  let asked = 0;
  const page = await open(t, { "": FIRST }, { rewards: () => ++asked === 1 ? new Promise(() => undefined) : Response.json(EARNED) });
  await waitFor(() => page.container.textContent!.includes("Your payouts and orders couldn’t load"), "that You waited long enough");
  await page.press("Try again");
  await page.shows("You", 1);
  assert.equal(asked, 2);
});

test("Try again asks for a wallet whose last read failed, though an earlier answer is cached", async (t) => {
  let asked = 0;
  // The page's own read fails, and so does its one retry.
  const wallet = () => ++asked > 2 ? Response.json(WALLET) : Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  const page = await open(t, { "": FIRST }, { rewards: () => Response.json(EARNED), wallet });
  await waitFor(() => asked === 2 && page.container.textContent!.includes("Some payouts and orders couldn’t load"), "what is missing");
  await page.press("Try again");
  await waitFor(() => !page.container.textContent!.includes("couldn’t load"), "that nothing is missing");
  await page.shows("You", 1);
});

test("a search of You that finds nothing says so once the rest answered", async (t) => {
  let answer!: (response: Response) => void;
  const page = await open(t, { "": FIRST }, { rewards: () => new Promise(resolve => { answer = resolve; }) });
  await page.shows("Buys", 2);
  await act(async () => { [...page.container.querySelectorAll<HTMLElement>('[role="radio"]')].find(({ textContent }) => textContent === "You")!.click(); });
  const field = page.container.querySelector<HTMLElement>('input[type="search"]')!;
  await act(async () => { setInputValue(field, "nova"); field.dispatchEvent(testEvent("input", { bubbles: true })); });
  await act(async () => { answer(Response.json({ ...EARNED, coins: [], payouts: [] })); });
  await waitFor(() => page.container.textContent!.includes("No matching signals"), "what the search found");
});

test("a buy the page offers stays in its place and is off once the coin's dev sells", async (t) => {
  const crowd = trade("buy", COINS.NOVA, [{ who: "mira", usd: "50" }, { who: "cussy", usd: "40" }, { who: "kai", usd: "30" }]);
  let live: SocialSignals = { ...FIRST, trades: [crowd] };
  const page = await open(t, { "": () => Response.json(live) });
  assert.match((await page.shows("Do now", 1))[0]!, /3 people bought.*View/);
  live = { ...live, trades: [trade("sell", COINS.NOVA, [{ who: "lulu", usd: "900", ago: 0, role: "dev", isNew: true }]), crowd] };
  await page.rings("95");
  assert.match(await waitFor(() => page.rows("Do now").find(text => text?.includes("Dev sold")), "why it is off"), /3 people bought/);
});

const earning = (id: string, symbol: string, quote_symbol: string, quote: string | null, left: string | null = null) => ({
  presale_id: `0x${id.repeat(64)}`, vault_id: `0x${id.repeat(64)}`, name: symbol, symbol, icon_url: "", quote_symbol, fee_share_bps: 5_000,
  collection_status: quote ? "ready" : "empty", collect: quote ? { meme: "0", quote } : null, residuals: left ? { meme: "0", quote: left } : null, received: { meme: "0", quote: "0" },
});
const earnings = (...rows: readonly ReturnType<typeof earning>[]) => () => Response.json({ earnings: rows, vestings: [], next_cursor: null });

/** The page's own limit on its wait (1.5 s) never comes, however slow the machine is. */
function waitsForever(t: TestContext) {
  const timer = window.setTimeout.bind(window);
  t.mock.method(window, "setTimeout", (run: () => void, ms?: number) => ms === 1_500 ? 0 : timer(run, ms));
}

const LARGEST = {
  "of two launches": { rows: [earning("a", "SMALL", "USDC", "5"), earning("b", "LARGE", "SUI", "72")], order: [/LARGE.*\$41/, /SMALL.*\$5/] },
  "of one launch": { rows: [earning("a", "PIP", "SUI", "1", "72")], order: [/Launch leftovers.*\$41/, /Creator fees.*\$0\.57/] },
};
for (const [name, { rows: claims, order }] of Object.entries(LARGEST)) test(`the largest claim ${name} stands first: the page waits for the price that says which one it is`, async (t) => {
  waitsForever(t);
  const price = Promise.withResolvers<Response>();
  let asked = false;
  const page = await open(t, { "": FIRST }, { also: {
    "/api/social/me/creator-earnings": earnings(...claims),
    "/api/social/prices": () => { asked = true; return price.promise; },
  } });
  // Every other read has answered, and the page had time to draw it: only the price is out.
  let quiet = 0;
  await waitFor(() => (quiet = asked && page.reading().every(key => key.includes("prices")) ? quiet + 1 : 0) > 5, "the price alone");
  assert.deepEqual(page.rows("Do now"), []);
  await act(async () => { price.resolve(Response.json(SUI_PRICE)); });
  const rows = await page.shows("Do now", 2);
  order.forEach((line, index) => assert.match(rows[index]!, line));
});

test("one claim opens the page without its price: there is nothing to order", async (t) => {
  waitsForever(t);
  const page = await open(t, { "": FIRST }, { also: {
    "/api/social/me/creator-earnings": earnings(earning("a", "NONE", "USDC", null), earning("b", "ONLY", "SUI", "72")),
    "/api/social/prices": () => new Promise(() => undefined),
  } });
  assert.match((await page.shows("Do now", 1))[0]!, /ONLY/);
});

type Page = Awaited<ReturnType<typeof open>>;
/** Five new buys: three on the page, two behind See all. */
const FIVE = [COINS.FERRO, COINS.CUSTARD, COINS.NOVA, COINS.PUFF, COINS.X69].map((coin, index) => trade("buy", coin, [{ who: "mira", usd: "50", ago: index * HOUR, isNew: true }]));
/** The server has one mark for all of them: after a visit it calls none new. */
const read = (trades: SocialSignals["trades"]) => trades.map(row => ({ ...row, new: false, people: row.people.map(person => ({ ...person, new: false })) }));
const seeAll = async (page: Page) => { await page.press("See all buys"); await page.shows("Buys", 5); };

/** One visit, with what the reader does on it. Says the title of Buys on opening. */
async function visit(t: TestContext, trades: SocialSignals["trades"], look?: (page: Page) => Promise<unknown>) {
  const page = await open(t, { "": { ...FIRST, trades } });
  await page.shows("Buys", Math.min(trades.length, 3));
  const said = page.container.querySelector('[data-group="buys"] h2')!.textContent;
  await look?.(page);
  await page.leave();
  return said;
}

test("a new row behind See all stays new until that list was open", async (t) => {
  assert.equal(await visit(t, FIVE), "Buys5 new");
  assert.equal(await visit(t, read(FIVE)), "Buys2 new");
  // One person's list shows them too, when all that is new is theirs.
  assert.equal(await visit(t, read(FIVE), async page => { await page.press("Mira"); await seeAll(page); await page.kind("All"); await page.press("Mira"); }), "Buys2 new");
  assert.equal(await visit(t, read(FIVE)), "Buys");
});

test("a list read while You still loads was read", async (t) => {
  const answer = Promise.withResolvers<Response>();
  const page = await open(t, { "": { ...FIRST, trades: FIVE } }, { rewards: () => answer.promise });
  await page.shows("Buys", 3);
  await seeAll(page);
  await page.kind("All");
  await act(async () => { answer.resolve(Response.json(EARNED)); });
  await page.shows("You", 1);
  await page.leave();
  assert.equal(await visit(t, read(FIVE)), "Buys");
});

test("a payment that stood behind You's skeleton stays new", async (t) => {
  const answer = Promise.withResolvers<Response>();
  const page = await open(t, { "": { ...FIRST, payouts: [{ ...PAID, read: false }] } }, { rewards: () => answer.promise });
  await page.shows("Buys", 2);
  await page.kind("Buys");
  await act(async () => { answer.resolve(Response.json(EARNED)); });
  await waitFor(() => page.calls.some(({ method }) => method === "POST"), "that the visit was marked as seen");
  await page.leave();
  const next = await open(t, { "": { ...FIRST, payouts: [PAID] } });
  await next.shows("You", 1);
  assert.equal(next.container.querySelector('[data-group="you"] h2')!.textContent, "You1 new");
});

test("a tab left open does not bring back what another one showed", async (t) => {
  const left = await open(t, { "": { ...FIRST, trades: FIVE } });
  await left.shows("Buys", 3);
  await visit(t, read(FIVE), seeAll);
  await act(async () => { document.dispatchEvent(testEvent("visibilitychange")); });
  await left.leave();
  assert.equal(await visit(t, read(FIVE)), "Buys");
});

test("a coin that moves while another list is open is new again", async (t) => {
  let live = FIRST;
  const page = await open(t, { "": () => Response.json(live) });
  await page.shows("Buys", 2);
  await page.kind("Sells");
  const trades = [trade("buy", COINS.FERRO, [{ who: "mira", usd: "900", ago: 0, isNew: true }]), CUSTARD, trade("sell", COINS.NOVA, [{ who: "kai", usd: "70", ago: 0, isNew: true }])];
  live = { ...FIRST, read_through: "95", trades };
  await page.rings("95");
  await waitFor(() => page.container.textContent!.includes("Show 1 new"), "the button for the sale");
  await page.press("Show 1 new");
  await page.shows("Sells", 1);
  await page.leave();
  assert.equal(await visit(t, read(trades).slice(0, 2)), "Buys1 new");
});

const says = (page: Awaited<ReturnType<typeof open>>, words: string) => waitFor(() => page.container.textContent!.includes(words) || null, `“${words}”`);
const more = (page: Awaited<ReturnType<typeof open>>) => [...page.container.querySelectorAll("button")].some(({ textContent }) => textContent === "Show more");
/** The older weeks it read, by their list. */
const olderReads = (page: Awaited<ReturnType<typeof open>>) => page.calls.flatMap(({ path }) => path.includes("cursor=") ? [path.split("?")[1]] : []);
const week = (coin: typeof COINS.PUFF, who: "mira" | "kai", days: number, next: string | null): SocialSignals =>
  ({ ...EMPTY, from_ms: NOW - days * 24 * HOUR, next_cursor: next, trades: [trade("buy", coin, [{ who, usd: "60", ago: days * 24 * HOUR }])] });

test("an opened group offers more only while an older week has a row for it, and reads each week once", async (t) => {
  const page = await open(t, { "": { ...FIRST, next_cursor: "w1" }, "w1:sell": EMPTY, w1: week(COINS.PUFF, "mira", 20, "w2"), w2: week(COINS.NOVA, "kai", 30, null) });
  await page.shows("Buys", 2);
  assert.deepEqual(olderReads(page), [], "nobody opened a group");
  await page.kind("Sells");
  await waitFor(() => page.container.textContent!.includes("No sells") || null, "that there are no sells");
  assert.equal(more(page), false);
  await page.kind("Buys");
  assert.match((await page.shows("Buys", 3))[2]!, /PUFF/);
  await page.press("Show more");
  assert.match((await page.shows("Buys", 4))[3]!, /NOVA/);
  assert.equal(more(page), false);
  await page.kind("Sells");
  await page.kind("Buys");
  await page.shows("Buys", 4);
  assert.deepEqual(olderReads(page), ["cursor=w1&list=sell", "cursor=w1&list=buy", "cursor=w2&list=buy"]);
});

test("under a person a press reads on to their next row, or says there is none", async (t) => {
  const page = await open(t, { "": { ...FIRST, next_cursor: "w1" }, w1: week(COINS.PUFF, "mira", 10, "w2"), w2: week(COINS.PUFF, "mira", 20, "w3"), w3: week(COINS.NOVA, "kai", 30, "w4"), w4: week(COINS.PUFF, "mira", 40, null) });
  await page.shows("Buys", 2);
  await page.kind("Buys");
  await page.shows("Buys", 3);
  await page.press("Kai");
  await page.shows("Buys", 1);
  await page.press("Show more");
  assert.match((await page.shows("Buys", 2))[1]!, /NOVA/);
  await page.press("Show more");
  await says(page, "Nothing older from Kai");
  assert.deepEqual([page.rows("Buys").length, more(page)], [2, false]);
  await page.press("Mira");
  assert.doesNotMatch(page.container.textContent!, /Nothing older/, "nobody asked that about Mira");
});

test("a press that looks through thirteen weeks in vain says how far back that was, and the next one goes on from there", async (t) => {
  const weeks = Array.from({ length: 15 }, (_, index) => [`w${index + 1}`, week(COINS.PUFF, "mira", 7 * (index + 1), `w${index + 2}`)]);
  const page = await open(t, { "": { ...FIRST, next_cursor: "w1" }, ...Object.fromEntries(weeks), w16: week(COINS.NOVA, "kai", 112, null) });
  await page.shows("Buys", 2);
  await page.kind("Buys");
  await page.shows("Buys", 3);
  await page.press("Kai");
  await page.press("Show more");
  await says(page, "Looked back to Sep 16");
  assert.deepEqual([page.rows("Buys").length, more(page), olderReads(page).length], [1, true, 14]);
  await page.press("Show more");
  assert.match((await page.shows("Buys", 2))[1]!, /NOVA/);
  assert.doesNotMatch(page.container.textContent!, /Looked back|Nothing older/);
});

test("another person or kind picked while a week loads never gets the answer meant for the first", async (t) => {
  let answer = () => {};
  const late = new Promise<void>((resolve) => { answer = resolve; });
  const page = await open(t, { "": { ...FIRST, next_cursor: "w1" }, "w1:sell": EMPTY, w1: week(COINS.PUFF, "mira", 10, "w2"), w2: async () => { await late; return Response.json(week(COINS.BRRR, "mira", 20, null)); } });
  await page.shows("Buys", 2);
  await page.kind("Buys");
  await page.shows("Buys", 3);
  await page.press("Kai");
  await page.press("Show more");
  await page.press("Mira");
  await act(async () => { answer(); });
  assert.match((await page.shows("Buys", 3))[2]!, /BRRR/);
  assert.doesNotMatch(page.container.textContent!, /Nothing older/);
  await page.press("Kai");
  await says(page, "Nothing older from Kai");
  await page.kind("Sells");
  await says(page, "No sells");
  assert.doesNotMatch(page.container.textContent!, /Nothing older/);
});

test("with a server that does not know the lists yet, a press reads past the weeks without a row of the open one", async (t) => {
  const sold = { ...EMPTY, from_ms: NOW - 30 * 24 * HOUR, next_cursor: "w4", trades: [trade("sell", COINS.NOVA, [{ who: "kai", usd: "60", ago: 30 * 24 * HOUR }])] };
  const page = await open(t, { "": { ...FIRST, next_cursor: "w1" }, w1: week(COINS.PUFF, "mira", 10, "w2"), w2: week(COINS.PUFF, "mira", 20, "w3"), w3: sold, w4: week(COINS.BRRR, "kai", 40, null) });
  await page.shows("Buys", 2);
  await page.kind("Sells");
  await waitFor(() => more(page) || null, "the button");
  await page.press("Show more");
  assert.match((await page.shows("Sells", 1))[0]!, /NOVA/);
  await page.press("Show more");
  await says(page, "Nothing older");
  assert.equal(more(page), false);
});

test("a coin stands once: a press reads past an older week that only repeats it", async (t) => {
  const reached = (coin: typeof COINS.PUFF, percent: number, days: number): SocialSignals["bonding"][number] =>
    ({ note: note(percent, { kind: "fill", title: `${coin.symbol} reached ${percent}% of its bonding target`, coin, occurred_at_ms: NOW - days * 24 * HOUR }), new: false, curve: null });
  const page = await open(t, {
    "": { ...FIRST, next_cursor: "w1", bonding: [reached(COINS.PUFF, 90, 1)] },
    w1: { ...EMPTY, next_cursor: "w2", bonding: [reached(COINS.PUFF, 70, 10), reached(COINS.NOVA, 60, 10)] },
    w2: { ...EMPTY, next_cursor: "w3", bonding: [reached(COINS.PUFF, 50, 20)] },
    w3: { ...EMPTY, bonding: [reached(COINS.BRRR, 40, 30), reached(COINS.NOVA, 30, 30)] },
  });
  const [puff] = await page.shows("Bonding", 1);
  await page.kind("Bonding");
  const two = await page.shows("Bonding", 2);
  assert.equal(two[0], puff, "as it is now, not as it was");
  await page.press("Show more");
  const three = await page.shows("Bonding", 3);
  assert.deepEqual(three.slice(0, 2), two);
  assert.match(three[2]!, /BRRR/);
  assert.equal(more(page), false);
});

test("an older week that fails says so on its button, which reads it again", async (t) => {
  let up = false;
  const page = await open(t, { "": { ...FIRST, next_cursor: "w1" }, w1: () => up ? Response.json(week(COINS.PUFF, "mira", 20, null)) : Response.json({ error: { code: "bad_request" } }, { status: 400 }) });
  await page.shows("Buys", 2);
  await page.kind("Buys");
  await waitFor(() => page.container.textContent!.includes("Try again") || null, "the retry");
  up = true;
  await page.press("Try again");
  await page.shows("Buys", 3);
  assert.doesNotMatch(page.container.textContent!, /Try again|Show more/);
});

test("a failed read offers a retry", async (t) => {
  let answer: () => Response = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  const page = await open(t, { "": () => answer() });
  const retry = await waitFor(() => page.container.querySelector<HTMLElement>('[role="alert"] button'), "the retry");
  assert.match(page.container.textContent!, /Your signals couldn’t load/);
  answer = () => Response.json(FIRST);
  await act(async () => { retry.click(); });
  await page.shows("Buys", 2);
});

test("a visitor is asked to sign in and nothing is read", async (t) => {
  const page = await open(t, { "": FIRST }, { signedIn: false });
  assert.match(page.container.textContent!, /Sign in to see your signals/);
  assert.equal(page.calls.length, 0);
});
