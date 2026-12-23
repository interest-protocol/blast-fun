import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import type { SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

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
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { UnreadNotificationsProvider, useUnreadNotificationsState } = await import("../notifications/use-unread-notifications.tsx");
const { COINS, EMPTY, HOUR, NOW, trade } = await import("./signals.example-data.ts");
const { SignalsScreen } = await import("./SignalsScreen.tsx");

const ME: SocialMeAccount = {
  account_id: "me", kind: "new", callsign: "jose", display_name: null, avatar_url: null, x_handle: null, verified: false,
  onboarding: { shown: true, completed: true }, privacy: "public", sharing_since_ms: null, wallets: [],
};
const FERRO = trade("buy", COINS.FERRO, [{ who: "mira", trades: 12, usd: "640", isNew: true }, { who: "cussy", trades: 3, usd: "180" }]);
const CUSTARD = trade("buy", COINS.CUSTARD, [{ who: "kai", usd: "15", ago: 2 * HOUR }]);
const FIRST: SocialSignals = { ...EMPTY, from_ms: NOW - HOUR, read_through: "90", trades: [FERRO, CUSTARD] };

type Answer = Response | (() => Response);

/** The page of an account without a wallet: `pages` answers the signals read by its cursor. */
async function open(t: TestContext, pages: Record<string, SocialSignals | Answer>, { signedIn = true, rewards }: Readonly<{ signedIn?: boolean; rewards?: Promise<Response> }> = {}) {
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
      const page = pages[url.searchParams.get("cursor") ?? ""]!;
      if (typeof page === "function") return page();
      return page instanceof Response ? page : Response.json(page);
    }
    if (url.pathname === "/api/social/me/rewards" && rewards) return rewards;
    if (url.pathname.endsWith("/notifications/read")) count = 0;
    if (url.pathname.startsWith("/api/social/me/notifications")) return Response.json({ unread_count: count });
    return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  window.scrollTo = () => undefined;
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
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
            <ToastProvider><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><Session /></PresetPrefsProvider></ToastProvider>
          </SocialAccountContext>
        </SocialViewerProvider>
      </PathnameContext></AppRouterContext>));
  });
  t.after(async () => {
    await act(async () => { root.unmount(); });
    client.clear();
    container.remove();
  });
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
  /** The reader's rewards answer, with one payout. */
  const earns = () => act(async () => {
    client.setQueryData(queryKeys.me.rewards.summary("jose"), {
      coins: [{ presale_id: "0x9", name: "Custard", symbol: "CUSTARD", icon_url: "", sale_decimals: 6, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, rounds: 1, payouts: 1, received: { meme: "0", quote: "1000000000" }, last_payout_ms: NOW - HOUR, waiting: null }],
      payouts: [{ presale_id: "0x9", round_id: "0x8", round_number: "0", meme_amount: "0", quote_amount: "1000000000", timestamp_ms: NOW - HOUR, digest: "paid", self_claimed: false }],
      next_cursor: null,
    });
  });
  return { calls, container, rows, press, shows, rings, earns };
}

test("the page shows one line a coin, a person's own share, and marks what it showed as seen once", async (t) => {
  const page = await open(t, { "": FIRST });
  assert.match((await page.shows("Buys", 2))[0]!, /FERRO.*15 buys.*\$820/);
  await page.press("Cussy");
  assert.match((await page.shows("Buys", 1))[0]!, /FERRO.*3 buys.*\$180/);
  const writes = page.calls.filter(({ method }) => method === "POST");
  assert.deepEqual(writes, [{ method: "POST", path: "/api/social/me/notifications/read?curves=1&signals=1", body: { through: "90" } }]);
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
  const page = await open(t, { "": FIRST }, { rewards: new Promise(() => undefined) });
  const before = await page.shows("Buys", 2);
  assert.equal(page.container.querySelectorAll('[data-group="you"] .k-sk-visual').length, 1);
  // A payout of the bell waits there too, so nothing is seen yet.
  const seen = () => page.calls.filter(({ method }) => method === "POST").length;
  assert.equal(seen(), 0);
  await page.earns();
  await waitFor(() => seen() === 1, "the page marked as seen");
  assert.match((await page.shows("You", 1))[0]!, /You got paid.*CUSTARD/);
  assert.deepEqual(page.rows("Buys"), before);
  assert.doesNotMatch(page.container.textContent!, /Show \d+ new/);
  assert.equal(page.container.querySelectorAll('[data-group="you"] [data-short="kept"]').length, 1);
});

test("what the reader earned says when it could not load, and comes with a retry as history", async (t) => {
  const page = await open(t, { "": FIRST });
  const retry = await waitFor(() => page.container.querySelector<HTMLElement>('[data-group="you"] [role="alert"] button'), "the retry");
  const before = await page.shows("Buys", 2);
  await act(async () => { retry.click(); });
  await page.earns();
  assert.match((await page.shows("You", 1))[0]!, /You got paid.*CUSTARD/);
  assert.deepEqual(page.rows("Buys"), before);
  assert.doesNotMatch(page.container.textContent!, /Show \d+ new/);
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

test("an opened group reads on through quiet weeks", async (t) => {
  const older: SocialSignals = { ...EMPTY, trades: [trade("buy", COINS.PUFF, [{ who: "mira", usd: "60", ago: 20 * 24 * HOUR }])] };
  const page = await open(t, { "": { ...FIRST, next_cursor: "w2" }, w2: { ...EMPTY, next_cursor: "w3" }, w3: older });
  await page.shows("Buys", 2);
  await act(async () => { [...page.container.querySelectorAll<HTMLElement>('[role="radio"]')].find(({ textContent }) => textContent === "Buys")!.click(); });
  await page.press("Show more");
  assert.match((await page.shows("Buys", 3))[2]!, /PUFF/);
});

test("a failed read offers a retry", async (t) => {
  let answer: () => Response = () => Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
  const page = await open(t, { "": () => answer() });
  const retry = await waitFor(() => page.container.querySelector<HTMLElement>('[role="alert"] button'), "the retry");
  assert.match(page.container.textContent!, /Your signals could not load/);
  answer = () => Response.json(FIRST);
  await act(async () => { retry.click(); });
  await page.shows("Buys", 2);
});

test("a visitor is asked to sign in and nothing is read", async (t) => {
  const page = await open(t, { "": FIRST }, { signedIn: false });
  assert.match(page.container.textContent!, /Sign in to see your signals/);
  assert.equal(page.calls.length, 0);
});
