import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { UseSocialAccount } from "../use-social-account.ts";
import { homeCoinRows } from "../../../../test/fixtures/workspace/coin-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { historyKey, parseRecents, recentCoin } from "./recent-coins.ts";

const { document, window } = installTestDom();
const { act, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { focusManager } = await import("@tanstack/react-query");
const { renderToString } = await import("react-dom/server");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { CoinPageRanges } = await import("#web/components/blast-ui/blocks/coin/coin-returns.ts");
const { coinsByIdsQuery } = await import("../coin-home/home-client.ts");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { RecentCoins } = await import("./RecentCoins.tsx");
const { dayMove } = await import("./use-recent-moves.ts");
const { previousPage } = await import("#web/components/blast-ui/previous-page.ts");

const first = recentCoin({ coinType: "0x1::one::ONE", symbol: "ONE", iconUrl: null, presaleId: "0x" + "a".repeat(64) })!;
const second = recentCoin({ coinType: "0x2::two::TWO", symbol: "INTERSTELLAR", iconUrl: null })!;
const session = (id: string) => ({
  status: "ready", sessionStatus: "authenticated", account: { account_id: id }, refresh: () => undefined,
}) as UseSocialAccount;
const row = { coin_type: first.coinType, presale_id: first.presaleId, lifecycle: "migrated", change_24h_bps: -320 } as HomeCoin;

test("stale or removed observations clear the move, and a fresh zero stays zero", () => {
  const clock = 500_000;
  assert.equal(dayMove(row, null, clock, clock), null);
  const young = { ...row, change_24h_from_ms: clock - 100 };
  assert.equal(dayMove(young, undefined, clock, clock), -320);
  assert.equal(dayMove(young, { coin_type: first.coinType, usd_price: "2", as_of_ms: clock }, clock, clock), -320);
  assert.equal(dayMove(row, undefined, 0, clock), null);
  const retained = { ...row, retainedMarketAsOf: clock - 1 };
  assert.equal(dayMove(retained, undefined, clock, clock), null);
  assert.equal(dayMove({ ...row, lifecycle: "open" }, undefined, clock, clock), null);
  assert.equal(dayMove({ ...row, change_24h_bps: 0 }, undefined, clock, clock), 0);
});

test("the minute boundary stops repricing without blanking a fresh server percentage", () => {
  const now = 100_000_000;
  const market = { ...row, live_inputs: {
    open_24h_usd: "1", open_24h_until_ms: now, baselines_until_ms: now + 60_000,
    circulating_supply: null, total_supply: null, open_1h_usd: null,
  } };
  const tick = { coin_type: first.coinType, usd_price: "2", as_of_ms: now, fresh_until_ms: now + 5000 };
  assert.equal(dayMove(market, { ...tick, as_of_ms: now - 1 }, now - 1000, now - 1), 10_000);
  assert.equal(dayMove(market, tick, now - 1000, now), -320);
  assert.equal(dayMove(market, undefined, now - 1000, now), -320);
  assert.equal(dayMove(market, tick, now - 180_000, now), null);
  assert.equal(dayMove(market, null, now - 1000, now), null);
  assert.equal(dayMove({ ...market, change_24h_from_ms: now - 86_400_000 }, tick, now - 1000, now), null);
  assert.equal(dayMove({ ...market, retainedMarketAsOf: now - 1000 } as HomeCoin, tick, now - 1000, now), null);
});

test("the row names the coin from its first visit, updates from the terminal, pins, removes and switches accounts", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const firstUser = session("first");
  const key = historyKey(firstUser)!;
  const secondUser = session("second");
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unseeded read"); });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    window.localStorage.removeItem(key);
    window.localStorage.removeItem(historyKey(secondUser)!);
  });
  const page = (coin: typeof first, user = firstUser, move = 840) => <StrictMode>
    <QueryProvider client={client}><SocialAccountContext value={user}>
      <CoinPageRanges value={{ "24h": move }}><RecentCoins {...coin} /></CoinPageRanges>
    </SocialAccountContext></QueryProvider>
  </StrictMode>;
  assert.match(renderToString(page(first)), /data-recent-coins/);
  assert.equal(window.localStorage.getItem(key), null);
  // The coin being viewed is there from the first visit.
  await act(async () => root.render(page(first)));
  assert.equal(host.querySelector('nav a[aria-current="page"]')?.getAttribute("href"), "/presale/" + first.presaleId);
  assert.equal(host.querySelectorAll("nav li").length, 1);
  assert.equal(parseRecents(window.localStorage.getItem(key)).coins.length, 1);
  const query = coinsByIdsQuery([first.presaleId!], "24h", 1, "market");
  const original: HomeCoin = { ...row, lifecycle: "open" };
  client.setQueryData(query.queryKey, {
    coins: [original], missing: [], window: "24h", clock_ms: Date.now(),
    as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 },
  });
  await act(async () => root.render(page(second)));
  assert.equal(host.querySelectorAll("nav li").length, 2);
  assert.match(host.querySelector('[aria-current="page"]')?.getAttribute("aria-label") ?? "", /INTERSTELLAR.*\+8.4%/);
  assert.equal(host.querySelector("li:last-child a")?.getAttribute("href"), "/presale/" + first.presaleId);
  const button = (label: string) => host.querySelector<HTMLButtonElement>('button[aria-label^="' + label + '"]')!;
  await act(async () => button("Pin INTERSTELLAR").click());
  assert.equal(button("Unpin INTERSTELLAR").getAttribute("aria-pressed"), "true");
  assert.equal(parseRecents(window.localStorage.getItem(key)).pin, second.coinType);
  await act(async () => root.render(page(second, firstUser, -320)));
  assert.match(host.querySelector('[aria-current="page"]')?.textContent ?? "", /−3.2%/);
  const header = coinsByIdsQuery([second.coinType], "24h", undefined, "row");
  const young = { ...row, coin_type: second.coinType, presale_id: null, change_24h_from_ms: Date.now() - 100 };
  await act(async () => {
    client.setQueryData(header.queryKey, {
      coins: [young], missing: [], window: "24h", clock_ms: Date.now(),
      as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 },
    });
  });
  await waitFor(() => host.querySelector('[aria-current="page"]')?.getAttribute("aria-label")?.includes("Since first price −3.2%"),
    "the current chip labels the shorter return");
  await act(async () => button("Remove ONE").click());
  assert.equal(host.querySelectorAll("nav li").length, 1);
  await act(async () => root.render(page(first, secondUser)));
  assert.deepEqual([...host.querySelectorAll("nav a")].map((link) => link.getAttribute("href")), ["/presale/" + first.presaleId], "another account starts its own row");
  assert.deepEqual(parseRecents(window.localStorage.getItem(key)).coins, [second]);
  await act(async () => button("Remove ONE").click());
  assert.equal(host.querySelector("nav"), null);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a browser that blocks storage still shows the coin being viewed", async (t) => {
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  t.mock.method(window.Storage.prototype, "setItem", () => { throw new Error("Storage is blocked"); });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unseeded read"); });
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={session("blocked")}>
    <CoinPageRanges value={{ "24h": 840 }}><RecentCoins {...first} /></CoinPageRanges>
  </SocialAccountContext></QueryProvider>));
  assert.equal(document.querySelector('nav[aria-label="Recent coins"] li a')?.textContent?.includes("ONE"), true);
});

test("the way back names the coin whose page was left, a presale's as well, and falls back to the kind of page", async (t) => {
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const original = window.location.href;
  const from = window.location.origin;
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    window.history.replaceState(null, "", original);
  });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unseeded read"); });
  const visit = async (path: string, coin: typeof first) => {
    window.history.replaceState(null, "", path);
    await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={session("back")}>
      <CoinPageRanges value={{}}><RecentCoins {...coin} /></CoinPageRanges>
    </SocialAccountContext></QueryProvider>));
  };
  await visit("/presale/0xone", first);
  await visit("/coin/two", second);
  // Another coin with the same name is another page.
  await visit("/coin/twin", { ...second, coinType: "0x9::two::TWO" });
  window.history.replaceState(null, "", "/coin/three");
  for (const [path, label] of [
    ["/presale/0xone", "ONE"], ["/coin/two?interval=1d", "INTERSTELLAR"], ["/coin/twin", "INTERSTELLAR"],
    ["/coin/unseen", "Coin"], ["/presale/0xunseen", "Presale"],
  ] as const) assert.equal(previousPage(from + path)?.label, label, path);
});

test("switching coins keeps fresh moves while a different batch loads, then trusts its answer", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const user = session("switch");
  const scope = historyKey(user)!;
  const host = document.createElement("div");
  const root = createRoot(host);
  const third = recentCoin({ coinType: "0x3::three::THREE", symbol: "THREE", iconUrl: null })!;
  window.localStorage.setItem(scope, JSON.stringify({ coins: [first, third], pin: null }));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    window.localStorage.removeItem(scope);
  });
  const now = Date.now();
  const market = (coins: HomeCoin[], at = now) => ({
    coins, missing: [] as string[], window: "24h" as const, clock_ms: at, as_of: { checkpoint: 3, timestamp_ms: at, lag_ms: 0 },
  });
  const other = { ...row, coin_type: third.coinType, presale_id: null };
  client.setQueryData(coinsByIdsQuery([third.coinType], "24h", 1, "market").queryKey, market([other], now - 180_000));
  client.setQueryData(coinsByIdsQuery([first.presaleId!], "24h", undefined, "row").queryKey,
    market([{ ...row, change_24h_bps: 42510, change_24h_from_ms: now - 5000 }]));
  const batch = coinsByIdsQuery([first.presaleId!, third.coinType].sort(), "24h", 1, "market");
  const answer = Promise.withResolvers<ReturnType<typeof market>>();
  const read = client.fetchQuery({ ...batch, queryFn: () => answer.promise });
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={user}>
    <CoinPageRanges value={{ "24h": 0 }}><RecentCoins {...second} /></CoinPageRanges>
  </SocialAccountContext></QueryProvider>));
  const links = host.querySelectorAll("nav a");
  assert.match(links[0]!.textContent ?? "", /0%/);
  assert.match(links[1]!.getAttribute("title") ?? "", /Since first price \+425\.1%/);
  assert.equal(links[1]!.querySelector("[data-short]"), null);
  assert.match(links[2]!.getAttribute("title") ?? "", /Loading change/);
  await act(async () => {
    const page = { ...market([other]), missing: [first.presaleId!], excluded: [] };
    answer.resolve(page);
    await read;
  });
  await waitFor(() => host.querySelector("nav li:last-child a")?.getAttribute("title")?.includes("−3.2%"), "fresh batch takes over");
  assert.equal(host.querySelectorAll("nav a").length, 3);
  assert.match(links[1]!.getAttribute("title") ?? "", /unavailable/);
  assert.equal(links[1]!.querySelector("span:last-child")!.textContent, "", "no move is an empty place, never a dash");
  assert.ok(parseRecents(window.localStorage.getItem(scope)).coins.some(c => c.coinType === first.coinType),
    "a missing result alone never erases a saved visit");
  assert.equal(fetch.mock.callCount(), 0);
});

test("coming back to the tab reads the other coins again at once, but not after a quick glance away or a failed read", async t => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const user = session("return");
  const scope = historyKey(user)!;
  const host = document.createElement("div");
  const root = createRoot(host);
  const other = recentCoin({ coinType: "0x3::three::THREE", symbol: "THREE", iconUrl: null })!;
  window.localStorage.setItem(scope, JSON.stringify({ coins: [other], pin: null }));
  const market = (bps: number, at: number) => ({
    coins: [{ ...homeCoinRows[0]!, coin_type: other.coinType, lifecycle: "migrated" as const, presale_id: null, change_24h_bps: bps }], missing: [], window: "24h" as const,
    clock_ms: at, as_of: { checkpoint: 3, timestamp_ms: at, lag_ms: 0 },
  });
  const { queryKey } = coinsByIdsQuery([other.coinType], "24h", 1, "market");
  const reads: string[] = [];
  let answer = () => Response.json(market(510, Date.now()));
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    reads.push(String(input));
    return answer();
  });
  t.after(async () => {
    focusManager.setFocused(undefined);
    Reflect.deleteProperty(document, "visibilityState");
    await act(async () => root.unmount());
    client.clear();
    window.localStorage.removeItem(scope);
  });
  const leaveAndReturn = () => act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
  const marketReads = () => reads.filter(url => url.includes(encodeURIComponent(other.coinType)) || url.includes(other.coinType));
  client.setQueryData(queryKey, market(-320, Date.now()));
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={user}>
    <CoinPageRanges value={{ "24h": 840 }}><RecentCoins {...second} /></CoinPageRanges>
  </SocialAccountContext></QueryProvider>));
  await leaveAndReturn();
  assert.equal(marketReads().length, 0, "a fresh answer is not read again");
  const move = () => host.querySelector("nav li:last-child a")?.getAttribute("title") ?? "";
  // The answer the tab was left with: `readAt` is when it arrived, `asOf` how old its figures are.
  const leftWith = (asOf: number, readAt = asOf) => act(async () => { client.setQueryData(queryKey, market(-320, asOf), { updatedAt: readAt }); });
  await leftWith(Date.now() - 150_000);
  await leaveAndReturn();
  assert.equal(marketReads().length, 1, "an old answer is read again on return, not at the next minute");
  await waitFor(() => move().includes("+5.1%"), "the other coin's percentage comes back");

  await leftWith(Date.now() - 150_000, Date.now());
  await leaveAndReturn();
  assert.equal(marketReads().length, 1, "an answer that arrived already expired is not asked for again within five seconds");

  // A hidden page gives up at once instead of retrying (`retryMarketRead`), so this refusal is the read's last word.
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  answer = () => Response.json({ error: { code: "rate_limited", message: "Slow down" } }, { status: 429, headers: { "retry-after": "60" } });
  await leftWith(Date.now() - 150_000);
  await leaveAndReturn();
  await waitFor(() => client.getQueryState(queryKey)?.status === "error", "the server refuses the read");
  await leaveAndReturn();
  assert.equal(marketReads().length, 2, "a return does not ask again before the server's wait is over");
});

test("a confirmed test presale and pinned curve leave storage together, a quiet coin stays", async t => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const user = session("test-markets");
  const scope = historyKey(user)!;
  const host = document.createElement("div");
  const root = createRoot(host);
  const curve = recentCoin({ coinType: "0x3::three::THREE", symbol: "THREE", iconUrl: null })!;
  const quiet = recentCoin({ coinType: "0x4::four::FOUR", symbol: "FOUR", iconUrl: null })!;
  window.localStorage.setItem(scope, JSON.stringify({ coins: [curve, first, quiet], pin: curve.coinType }));
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    window.localStorage.removeItem(scope);
  });
  const excluded = [curve.coinType, first.presaleId!];
  const query = coinsByIdsQuery([...excluded, quiet.coinType].sort(), "24h", 1, "market");
  client.setQueryData(query.queryKey, {
    coins: [{ ...row, coin_type: quiet.coinType, presale_id: null, change_24h_bps: null }],
    missing: excluded, excluded, window: "24h", clock_ms: Date.now(),
    as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 },
  });
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={user}>
    <RecentCoins {...second} />
  </SocialAccountContext></QueryProvider>));
  await waitFor(() => host.querySelector("nav li:last-child a")?.getAttribute("title")?.includes("FOUR"), "quiet market stays");
  assert.deepEqual(parseRecents(window.localStorage.getItem(scope)), { coins: [second, quiet], pin: null });
  assert.equal(host.querySelectorAll("nav a").length, 2);
  assert.equal(fetch.mock.callCount(), 0);
});

test("History freezes the first quote on mount, then resets it on the next visit only", async () => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const guest = { status: "signed_out", sessionStatus: "signed_out", account: null, refresh: () => undefined } as UseSocialAccount;
  const scope = historyKey(guest)!;
  const user = { owner: "guest", scope, getAccessToken: async () => null };
  const { readVisits, saveHistory } = await import("../history/visits.ts");
  const { sinceVisit } = await import("../history/history.ts");
  const root = createRoot(document.createElement("div"));
  const quote = (price: string) => client.setQueryData(coinsByIdsQuery([second.coinType], "24h", undefined, "row").queryKey, {
    coins: [{ ...row, coin_type: second.coinType, presale_id: null, price_usd: price, price_as_of_ms: Date.now() }],
    missing: [], window: "24h", clock_ms: Date.now(), as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 },
  });
  const page = () => <StrictMode><QueryProvider client={client}><SocialAccountContext value={guest}>
    <RecentCoins {...second} />
  </SocialAccountContext></QueryProvider></StrictMode>;
  const baseline = async () => {
    const visits = await readVisits(user, new AbortController().signal);
    assert.equal(visits.length, 1);
    const visit = visits[0]!.visit;
    assert.equal(visit.kind, "coin");
    return visit.price;
  };
  try {
    quote("1");
    await act(async () => root.render(page()));
    assert.equal(await baseline(), "1");
    await act(async () => { quote("5"); root.render(page()); });
    assert.equal(sinceVisit("5", await baseline())?.text, "+400%");
    await act(async () => root.render(null));
    await act(async () => root.render(page()));
    assert.equal(await baseline(), "5");
    await saveHistory(user, Promise.resolve({ action: "clear" }));
    assert.deepEqual(await readVisits(user, new AbortController().signal), []);
    assert.deepEqual(parseRecents(window.localStorage.getItem(scope)).coins, []);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    window.localStorage.removeItem(scope);
    window.localStorage.removeItem("blast.history.v1/guest");
  }
});

test("a visit to a graduated presale takes its price from the page's own read, and asks for the coin no second time", async t => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const guest = { status: "signed_out", sessionStatus: "signed_out", account: null, refresh: () => undefined } as UseSocialAccount;
  const user = { owner: "guest", scope: historyKey(guest)!, getAccessToken: async () => null };
  const { readVisits, saveHistory } = await import("../history/visits.ts");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  // SaleMarket's read: by the sale, with the 100 holders its table shows.
  client.setQueryData<unknown>(coinsByIdsQuery([first.presaleId!], "24h", 100, "row").queryKey, {
    coins: [{ ...row, price_usd: "7", price_as_of_ms: Date.now() }],
    missing: [], window: "24h", clock_ms: Date.now(), as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 },
  });
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    await saveHistory(user, Promise.resolve({ action: "clear" }));
    client.clear();
    window.localStorage.removeItem(user.scope);
  });
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={guest}>
    <RecentCoins {...first} />
  </SocialAccountContext></QueryProvider>));
  const [visit] = await readVisits(user, new AbortController().signal);
  assert.equal(visit?.visit.kind === "coin" && visit.visit.price, "7");
  assert.equal(fetch.mock.callCount(), 0);
});

// QCAT's pool answered with 140 characters. The server takes 100, so it was never saved.
for (const [kind, price, kept] of [
  ["long", "0.000030211816735494289633919888077780594406876161078651581238983528058343535274691289553596526529753718559589970027445815503597259521484375", "0.000030211816735494288"],
  ["tiny", "0.00000000000000000000123456789", "0.00000000000000000000123456789"],
] as const) test("a listed coin with a " + kind + " price is saved in History with a price that is short and never 0", async t => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const { historySchema, writeHistorySchema } = await import("@blast/core/web/contracts/history.ts");
  const { readVisits, saveHistory } = await import("../history/visits.ts");
  const { sinceVisit } = await import("../history/history.ts");
  const guest = { status: "signed_out", sessionStatus: "signed_out", account: null, refresh: () => undefined } as UseSocialAccount;
  const user = { owner: "guest", scope: historyKey(guest)!, getAccessToken: async () => null };
  client.setQueryData<unknown>(coinsByIdsQuery([second.coinType], "24h", undefined, "row").queryKey, {
    coins: [{ ...row, coin_type: second.coinType, presale_id: null, price_usd: price, price_as_of_ms: Date.now() }],
    missing: [], window: "24h", clock_ms: Date.now(), as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 },
  });
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    await saveHistory(user, Promise.resolve({ action: "clear" }));
    client.clear();
    window.localStorage.removeItem(user.scope);
  });
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={guest}>
    <RecentCoins {...second} />
  </SocialAccountContext></QueryProvider>));
  const records = await readVisits(user, new AbortController().signal);
  const visit = records[0]?.visit;
  assert.ok(visit?.kind === "coin");
  assert.equal(visit.price, kept);
  const owner = "00000000-0000-4000-8000-000000000000";
  assert.ok(writeHistorySchema.safeParse({ owner, change: { action: "visit", visit } }).success, "the server takes the visit");
  assert.ok(historySchema.safeParse({ owner, records }).success, "and gives it back");
  assert.equal(sinceVisit(price, visit.price)?.text, "0%", "the same price reads as unchanged");
});

test("a visit to a raise asks for no coin: it has no price, and a kept answer would hide the pool when trading starts", async t => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const guest = { status: "signed_out", sessionStatus: "signed_out", account: null, refresh: () => undefined } as UseSocialAccount;
  const user = { owner: "guest", scope: historyKey(guest)!, getAccessToken: async () => null };
  const { readVisits, saveHistory } = await import("../history/visits.ts");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    await saveHistory(user, Promise.resolve({ action: "clear" }));
    client.clear();
    window.localStorage.removeItem(user.scope);
  });
  await act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={guest}>
    <RecentCoins raising {...first} />
  </SocialAccountContext></QueryProvider>));
  const [visit] = await readVisits(user, new AbortController().signal);
  assert.equal(visit?.visit.kind === "coin" && visit.visit.price, null);
  assert.equal(fetch.mock.callCount(), 0);
});

test("guest cleanup respects queued visits, clears and ordinary missing markets", async t => {
  const { pruneGuestVisits, readVisits, saveHistory } = await import("../history/visits.ts");
  const user = { owner: "guest", scope: "guest-test-recent", getAccessToken: async () => null };
  const save = (coin: typeof first) => saveHistory(user, Promise.resolve({ action: "visit", visit: {
    kind: "coin", key: coin.coinType, presaleId: coin.presaleId, symbol: coin.symbol, price: null,
  } }));
  const clear = () => saveHistory(user, Promise.resolve({ action: "clear" }));
  t.after(async () => { await clear(); window.localStorage.removeItem(user.scope); });
  await clear();
  const blocked = new Set([first.presaleId!]);
  await Promise.all([save(first), save(second), pruneGuestVisits(blocked)]);
  const read = () => readVisits(user, new AbortController().signal);
  assert.deepEqual((await read()).map(row => row.visit.key), [second.coinType]);
  await Promise.all([clear(), pruneGuestVisits(blocked)]);
  assert.deepEqual(await read(), []);
});

// Fails if a rule cuts a tab's name under 8 characters again, resting or while editing (jsdom lays nothing out).
test("an 8-letter name has room in a coin tab, resting and while editing", () => {
  const limits = new Map<string, string[]>();
  postcss.parse(readFileSync(new URL("./RecentCoins.module.css", import.meta.url), "utf8")).walkDecls(/^(max-inline-size|grid-template-columns)$/, ({ prop, value, parent }) => {
    const { selector } = parent as postcss.Rule;
    if (/\.chip (a|b)$/.test(selector)) limits.set(`${prop} ${selector}`, [...limits.get(`${prop} ${selector}`) ?? [], value]);
  });
  assert.deepEqual(Object.fromEntries(limits), {
    "max-inline-size .chip b": ["8ch"],
    "grid-template-columns .chip a": ["1.125rem minmax(7ch, auto)"],
    "grid-template-columns .recent [data-browsing] .chip a": ["1.125rem minmax(0, 1fr)"],
    "max-inline-size .recent [data-browsing] .chip b": ["100%"],
  });
});

test("a phone's coin page has no recent coins row, and a presale still raising keeps it", async (t) => {
  t.mock.method(window, "matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }));
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const guest = { status: "signed_out", sessionStatus: "signed_out", account: null, refresh: () => undefined } as UseSocialAccount;
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); window.localStorage.removeItem(historyKey(guest)!); });
  const show = (raising: boolean) => act(async () => root.render(<QueryProvider client={client}><SocialAccountContext value={guest}><RecentCoins raising={raising} {...first} /></SocialAccountContext></QueryProvider>));
  await show(false);
  assert.equal(container.querySelector("nav"), null);
  await show(true);
  assert.ok(container.querySelector('nav[aria-label="Recent coins"]'));
});
