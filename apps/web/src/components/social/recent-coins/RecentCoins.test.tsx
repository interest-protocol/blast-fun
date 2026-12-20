import assert from "node:assert/strict";
import test from "node:test";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { UseSocialAccount } from "../use-social-account.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { historyKey, parseRecents, recentCoin } from "./recent-coins.ts";

const { document, window } = installTestDom();
const { act, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { CoinPageRanges } = await import("#web/components/blast-ui/blocks/coin/coin-returns.ts");
const { coinsByIdsQuery } = await import("../coin-home/home-client.ts");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { RecentCoins } = await import("./RecentCoins.tsx");
const { dayMove } = await import("./use-recent-moves.ts");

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

test("the row reserves its slot, updates from the terminal, pins, removes and switches accounts", async (t) => {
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
  const page = (coin: typeof first, user = firstUser, move = 840, tabs = false) => <StrictMode>
    <QueryProvider client={client}><SocialAccountContext value={user}>
      <CoinPageRanges value={{ "24h": move }}><RecentCoins {...coin} tabs={tabs} /></CoinPageRanges>
    </SocialAccountContext></QueryProvider>
  </StrictMode>;
  assert.match(renderToString(page(first)), /data-recent-coins/);
  assert.equal(window.localStorage.getItem(key), null);
  await act(async () => root.render(page(first)));
  assert.equal(host.querySelector("nav"), null);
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
  assert.equal(host.querySelector("nav"), null);
  await act(async () => root.render(page(first, secondUser)));
  assert.equal(host.querySelector("nav"), null);
  assert.deepEqual(parseRecents(window.localStorage.getItem(key)).coins, [second]);
  // The terminal keeps a direct destination visible from the first visit.
  await act(async () => root.render(page(first, secondUser, 840, true)));
  assert.equal(host.querySelector('nav a[aria-current="page"]')?.getAttribute("href"), "/presale/" + first.presaleId);
  assert.equal(host.querySelectorAll("nav li").length, 1);
  await act(async () => button("Remove ONE").click());
  assert.equal(host.querySelector("nav"), null);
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
