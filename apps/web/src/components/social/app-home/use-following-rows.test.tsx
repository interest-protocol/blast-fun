import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { UseSocialAccount } from "../use-social-account";
import type { WatchlistCalls } from "../watchlist/watchlist-store";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { notifyManager } = await import("@tanstack/react-query");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { followedFiguresQuery, followingCoinPagesQuery } = await import("../coin-home/home-client");
const { useWatchStar, WatchlistProvider } = await import("../watchlist/Watchlist");
const { statKey } = await import("./app-home-live.ts");
const { useFollowingRows, useLaunchFollows } = await import("./use-following-rows");
const { useLaunchFilters } = await import("./LaunchFilters.tsx");

// TanStack tells a list about its answer on a later task; here `act` sees it.
notifyManager.setScheduler(queueMicrotask);

const [OWN, SHARED, THEIRS, LATER] = ["own", "shared", "theirs", "later"].map((name, at) => `0x${at + 1}::${name}::C`) as [string, string, string, string];
const coin = (type: string, buyers: number) => ({
  presale_id: null, launch_id: `0x${"a".repeat(64)}`, coin_type: type, symbol: type.split("::")[1], lifecycle: "live", sale: null, quote: { type: "0x2::sui::SUI" },
  curve: { lifecycle: "live", progress_bps: 1_200, quote_remaining: "1" }, activity: { buyers, sellers: 0, claimers: 0, latest_ms: null },
}) as unknown as HomeCoin;
const ACCOUNT = { status: "ready", account: { account_id: "account", wallets: [] }, refresh: () => {} } as unknown as UseSocialAccount;
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
const token = async () => "token";
const asOf = () => ({ checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 });

/** What can fail: the coins your people bought, those coins' figures, and the list of coins you follow. */
type Read = "people" | "coins" | "keys";

/** Both lists for one signed-in viewer. A read stays open until the test lands it, or fails while its name is in `down`. */
async function open(t: TestContext, { keys, down = [] }: Readonly<{ keys: readonly string[]; down?: Read[] }>) {
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => {
    const path = String(input instanceof Request ? input.url : input);
    const failed = path.includes("/me/home/following") ? down.includes("people") : path.includes("/home/coins") && down.includes("coins");
    return failed ? Promise.resolve(new Response("{}", { status: 503 })) : new Promise<Response>(() => {});
  });
  const calls: WatchlistCalls = {
    keys: async () => down.includes("keys") ? { status: "error", code: "unavailable" } as never : { status: "ok", body: { keys: [...keys] }, httpStatus: 200 },
    page: async () => ({ status: "error", code: "unavailable" }) as never,
    set: async () => ({ status: "ok", body: null, httpStatus: 204 }),
  };
  const client = createTestQueryClient();
  const now = {} as { trending: ReturnType<typeof useFollowingRows>; launches: ReturnType<typeof useLaunchFollows>; toggle: Record<string, () => void> };
  function Lists() {
    const trending = useFollowingRows("24h");
    const launches = useLaunchFollows(true);
    const filters = useLaunchFilters({ signedOut: false, onlyHeld: false, onlyFollowed: true, select: () => {} }, { positions: "pending", positionOwner: null, positionPresales: new Map(), heldOf: () => ({ usd: null, worth: "", gain: null }) }, () => {});
    const own = useWatchStar({ presale_id: OWN, name: "own" });
    const later = useWatchStar({ presale_id: LATER, name: "later" });
    useLayoutEffect(() => { Object.assign(now, { trending, launches, toggle: { [OWN]: own.toggle, [LATER]: later.toggle } }); });
    return filters.notice;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router as never}>
    <SocialViewerProvider signedIn sessionIdentity="first" callsign="viewer" getAccessToken={token}><SocialAccountContext value={ACCOUNT}>
      <WatchlistProvider signedIn viewerKey="viewer" getAccessToken={token} calls={calls}><ToastProvider><Lists /></ToastProvider></WatchlistProvider>
    </SocialAccountContext></SocialViewerProvider>
  </AppRouterContext></QueryProvider>));
  // The answer ends the read that was open for it.
  const land = (key: readonly unknown[], data: unknown) => act(async () => {
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, data);
  });
  return {
    now,
    rows: () => now.trending.all.map((row) => row.symbol),
    /** What people you follow bought, then those coins' own figures. */
    people: async (following: number, types: readonly string[]) => {
      const coins = types.map((type) => coin(type, 1));
      await land(followingCoinPagesQuery(token, "viewer", "24h", 50).queryKey, { pageParams: [1], pages: [{ mode: "coins", window: "24h", following, coins, page: 1, pages: 1, total: coins.length, as_of: asOf() }] });
      if (types.length > 0) await land(followedFiguresQuery([...types].toSorted(), "24h").queryKey, { coins, missing: [], as_of: asOf() });
    },
    coins: (types: readonly string[]) => land(followedFiguresQuery([...types].toSorted(), "24h").queryKey, { coins: types.map((type) => coin(type, 0)), missing: [], as_of: asOf() }),
  };
}
const names = (keys: ReadonlySet<string> | null) => keys && [...keys].map((key) => key.split("::")[1]).toSorted();

test("Following waits for both halves, then shows a coin you follow without a trade and one in both halves once", async (t) => {
  const list = await open(t, { keys: [OWN, SHARED] });
  await list.people(2, [SHARED, THEIRS]);
  assert.deepEqual([list.rows(), list.now.trending.state], [[], "loading"]);
  assert.deepEqual(names(list.now.launches.keys), ["own", "shared", "theirs"], "Launches needs no figures to know its coins");
  await list.coins([OWN, SHARED]);
  assert.deepEqual([list.rows(), list.now.trending.state, list.now.trending.failed], [["shared", "theirs", "own"], "rows", false]);
});

test("Launches shows nothing until both halves are known", async (t) => {
  const list = await open(t, { keys: [OWN] });
  assert.deepEqual([list.now.launches.keys, list.now.launches.failed], [null, false]);
  await list.people(0, []);
  assert.deepEqual(names(list.now.launches.keys), ["own"], "someone who follows no person still has their coins");
});

test("when the people read fails your coins stay up, through a retry too, and the line names what is missing", async (t) => {
  const down: Read[] = ["people"];
  const list = await open(t, { keys: [OWN], down });
  await list.coins([OWN]);
  await waitFor(() => list.now.trending.failed, "the people read to fail");
  assert.deepEqual([list.rows(), list.now.trending.gap], [["own"], "Coins bought by people you follow didn’t load."]);
  assert.deepEqual([names(list.now.launches.keys), list.now.launches.gap, list.now.launches.failed], [["own"], "Coins bought by people you follow didn’t load.", false]);
  down.length = 0;
  await act(async () => { void list.now.trending.refetch(); });
  assert.deepEqual([list.rows(), names(list.now.launches.keys)], [["own"], ["own"]]);
  await list.people(1, [THEIRS]);
  assert.deepEqual([list.rows(), names(list.now.launches.keys), list.now.trending.gap], [["theirs", "own"], ["own", "theirs"], null]);
});

test("when your followed coins fail to load, what your people bought stays up", async (t) => {
  const list = await open(t, { keys: [OWN], down: ["keys"] });
  await list.people(1, [THEIRS]);
  assert.deepEqual([list.rows(), list.now.trending.gap, list.now.trending.failed], [["theirs"], "Some coins you follow didn’t load.", true]);
  assert.deepEqual([names(list.now.launches.keys), list.now.launches.gap], [["theirs"], "Some coins you follow didn’t load."]);
});

test("a failed half with nothing in the other is a failure, never an empty list", async (t) => {
  const down: Read[] = ["people"];
  const list = await open(t, { keys: [], down });
  await waitFor(() => list.now.trending.failed, "the people read to fail");
  assert.equal(list.now.trending.state, "failed");
  assert.deepEqual([list.now.launches.keys, list.now.launches.failed], [null, true]);
  down.length = 0;
  await act(async () => { void list.now.launches.refetch(); });
  assert.deepEqual([list.now.trending.state, list.now.launches.keys, list.now.launches.failed], ["loading", null, false], "a retry under way says nothing yet");
});

test("Launches offers Retry when your followed coins did not load and your people bought nothing", async (t) => {
  const down: Read[] = ["keys"];
  const list = await open(t, { keys: [OWN], down });
  await list.people(1, []);
  const alert = () => document.querySelector('[role="alert"]')?.textContent;
  assert.match(alert() ?? "", /Following unavailable.*Retry.*Clear filters/);
  down.length = 0;
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Retry Following"]')!.click());
  assert.equal(alert(), undefined);
  assert.deepEqual(names(list.now.launches.keys), ["own"], "the coins you follow are read again");
});

test("Following is empty for nobody and no coin, and quiet only when no coin is followed", async (t) => {
  const nobody = await open(t, { keys: [] });
  await nobody.people(0, []);
  assert.equal(nobody.now.trending.state, "none");
  const quiet = await open(t, { keys: [] });
  await quiet.people(3, []);
  assert.equal(quiet.now.trending.state, "quiet");
  const own = await open(t, { keys: [OWN] });
  await own.people(0, []);
  await own.coins([OWN]);
  assert.deepEqual([own.now.trending.state, own.rows()], ["rows", ["own"]]);
});

test("an unfollowed coin leaves at once and a newly followed one joins when it is read; the others never leave the screen", async (t) => {
  const list = await open(t, { keys: [OWN] });
  await list.people(1, [THEIRS]);
  await list.coins([OWN]);
  await act(async () => list.now.toggle[LATER]!());
  assert.deepEqual([list.rows(), list.now.trending.state], [["theirs", "own"], "rows"]);
  assert.ok(list.now.launches.keys?.has(statKey(LATER)));
  await list.coins([OWN, LATER]);
  assert.deepEqual(list.rows(), ["theirs", "later", "own"]);
  await act(async () => list.now.toggle[OWN]!());
  assert.deepEqual(list.rows(), ["theirs", "later"]);
  assert.deepEqual(names(list.now.launches.keys), ["later", "theirs"]);
});
