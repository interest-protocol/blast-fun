import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";

import { installTestDom, type TestElement } from "../../../test/fixtures/social/test-dom.ts";

/**
 * OA-38: the feed's keyset pages are one TanStack infinite query
 * (`feed-query.ts`). The server's first page is its initial data (no read on
 * the first paint); each page is read once however often the end comes near
 * or "Show more" is pressed; a list that goes away stops the page it was
 * reading.
 *
 * Every read is held open until the test answers it, so "in flight" is a
 * state the test controls. Layout and pixels are the browser check's.
 */

const dom = installTestDom();

/** The sentinel's observers, so a test can say "the end of the list came near". */
const observers: { callback: IntersectionObserverCallback; targets: unknown[] }[] = [];
class CapturingObserver {
  readonly targets: unknown[] = [];
  constructor(readonly callback: IntersectionObserverCallback) {
    observers.push(this);
  }
  observe(target: unknown) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    this.targets.length = 0;
  }
  takeRecords() {
    return [];
  }
}
Object.defineProperty(globalThis, "IntersectionObserver", { value: CapturingObserver, configurable: true, writable: true });
Object.defineProperty(dom.window, "IntersectionObserver", { value: CapturingObserver, configurable: true, writable: true });

type Read = { url: string; signal: AbortSignal | null; resolve: (response: Response) => void };
const requests: string[] = [];
let reads: Read[] = [];
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://127.0.0.1");
  if (url.pathname === "/api/social/card-identities") return Promise.resolve(json(Object.fromEntries(url.searchParams.get("callsigns")!.split(",").map((callsign) => [callsign, null]))));
  const path = `${url.pathname}${url.search}`;
  requests.push(path);
  const signal = init?.signal ?? null;
  return new Promise<Response>((resolve, reject) => {
    signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    reads.push({ url: path, signal, resolve });
  });
}) as typeof fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const { InfiniteQueryObserver } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { feedItem, feedPage, FIXTURE_NOW } = await import("../../../test/fixtures/social/feed-fixtures.ts");
const { FeedList } = await import("./FeedList");
const { KitButton } = await import("#web/components/blast-ui/kit/KitButton.tsx");
const { PnlCardDialog } = await import("#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts");
const { ProfileTabs } = await import("#web/app/(app)/(social)/crew/_profile/ProfileTabs.tsx");
const { feedItems, feedQuery, restartFeed } = await import("./feed-query");

const ENDPOINT = "/api/social/feed?tab=for_you";
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

let client = createTestQueryClient();
const shown = () => feedItems(client.getQueryData(queryKeys.feed.list(ENDPOINT))).map((item) => item.entry_id);

/** Answers the first open read whose path matches. */
async function answer(match: RegExp, response: Response) {
  const at = reads.findIndex((read) => match.test(read.url));
  assert.ok(at >= 0, `a read of ${match} is out (out: ${reads.map((read) => read.url).join(", ") || "none"})`);
  const [read] = reads.splice(at, 1);
  read!.resolve(response);
  await settle();
}

/** Mounts `node` with a new query client (or, `again`, the last one: a later visit in the same browser session). */
async function mount(node: ReactNode, again = false) {
  observers.length = 0;
  requests.length = 0;
  reads = [];
  if (!again) client = createTestQueryClient();
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(withQueryClient(client, <PathnameContext value="/">{node}</PathnameContext>)));
  await settle();
  return {
    container,
    update: async (next: ReactNode) => {
      await act(async () => root.render(withQueryClient(client, <PathnameContext value="/">{next}</PathnameContext>)));
      await settle();
    },
    unmount: async () => {
      await act(async () => root.unmount());
      await settle();
      container.parentNode?.removeChild(container);
    },
  };
}

const list = (initial: ReturnType<typeof feedPage> | null) => <FeedList endpoint={ENDPOINT} heading="Home feed" initial={initial} nowMs={FIXTURE_NOW} />;

/** The observer on the sentinel below the list: `report()` is "the end of the list came near". */
function sentinelOf(container: TestElement) {
  const watching = observers.filter((observer) => observer.targets.some((target) => (target as TestElement).parentNode === container.querySelector<HTMLElement>(".more")));
  assert.equal(watching.length, 1, "one observer, on the sentinel below the list");
  const sentinel = watching[0]!;
  return { report: () => sentinel.callback([{ isIntersecting: true } as IntersectionObserverEntry], sentinel as unknown as IntersectionObserver) };
}

async function nearEnd(container: TestElement) {
  const sentinel = sentinelOf(container);
  await act(async () => sentinel.report());
}

/** Presses the first button whose text has `text`, as the reader would. */
async function press(container: TestElement, text: string, times = 1) {
  const target = button(container, text);
  assert.ok(target, `a "${text}" button`);
  await act(async () => {
    for (let press = 0; press < times; press += 1) target.click();
  });
  await settle();
}

const button = (container: TestElement, text: string) => [...container.querySelectorAll("button")].find((one) => one.textContent?.includes(text)) ?? null;
const PAGE_2 = feedPage({ items: [feedItem({ entry_id: "a:4998:1:0:0" }), feedItem({ entry_id: "a:4999:1:0:0" })], next_cursor: "cursor-2" });

test("the server's first page is the query's data: nothing is read on the first paint, and nothing refetches it", async () => {
  const { container, unmount } = await mount(list(feedPage()));
  try {
    assert.deepEqual(requests, [], "no read on mount");
    assert.deepEqual(shown(), ["a:5000:1:0:0", "a:4999:1:0:0"]);
    // A reconnect and an invalidation of every public read leave the reader's pages alone.
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.public });
      await client.refetchQueries();
    });
    await settle();
    assert.deepEqual(requests, [], "the pages are the reader's session: nothing reads them behind the reader");
    assert.equal(container.querySelector("section")?.getAttribute("aria-busy"), "false");
  } finally {
    await unmount();
  }
});

test("paging: one request per page however often the end comes near or Show more is pressed; a repeated entry shows once", async () => {
  const { container, unmount } = await mount(list(feedPage()));
  try {
    // The sentinel and the keyboard's Show more, reported and pressed over and over before the list draws again.
    const sentinel = sentinelOf(container);
    const showMore = button(container, "Show more");
    await act(async () => {
      for (let again = 0; again < 3; again += 1) {
        sentinel.report();
        showMore?.click();
      }
    });
    await settle();
    assert.deepEqual(requests, [`${ENDPOINT}&cursor=cursor-1`], "one read of the next page, however often it was asked for");
    assert.equal(container.querySelector("section")?.getAttribute("aria-busy"), "true");
    assert.ok(container.querySelector('[role="status"][aria-label="Loading more theses"]'));
    await answer(/cursor=cursor-1/, json(PAGE_2));
    assert.deepEqual(shown(), ["a:5000:1:0:0", "a:4999:1:0:0", "a:4998:1:0:0"], "the rank moved: a:4999 is not shown twice");
    await nearEnd(container);
    assert.deepEqual(requests, [`${ENDPOINT}&cursor=cursor-1`, `${ENDPOINT}&cursor=cursor-2`], "then the page after it, by the new cursor");
  } finally {
    await unmount();
  }
});

test("showing new posts replaces an in-flight older page and reads from the newest cursor", async () => {
  requests.length = 0;
  reads = [];
  const queryClient = createTestQueryClient();
  const options = feedQuery(ENDPOINT, feedPage());
  const observer = new InfiniteQueryObserver(queryClient, { ...options, select: feedItems });
  const off = observer.subscribe(() => {});
  try {
    const older = observer.fetchNextPage({ cancelRefetch: false });
    const oldRequest = reads.find((read) => /cursor=cursor-1$/.test(read.url));
    assert.ok(oldRequest?.signal, "the older page is still pending when Show new is pressed");
    const fresh = restartFeed(queryClient, options.queryKey, observer.refetch);
    assert.deepEqual(requests, [`${ENDPOINT}&cursor=cursor-1`, ENDPOINT]);
    assert.equal(oldRequest.signal.aborted, true);
    await answer(/feed\?tab=for_you$/, json(feedPage({
      items: [feedItem({ entry_id: "a:5001:1:0:0" })], next_cursor: "new-cursor",
    })));
    assert.deepEqual((await fresh).data?.map((item) => item.entry_id), ["a:5001:1:0:0"]);
    oldRequest.resolve(json(PAGE_2));
    await older;
    assert.deepEqual(feedItems(queryClient.getQueryData(options.queryKey)).map((item) => item.entry_id), ["a:5001:1:0:0"]);
  } finally {
    off();
    queryClient.clear();
  }
});

test("a list that goes away stops the page it was reading", async () => {
  const { container, unmount } = await mount(list(feedPage()));
  await nearEnd(container);
  const read = reads.find((one) => /cursor=cursor-1/.test(one.url));
  assert.ok(read?.signal, "the page read carries the query's signal");
  assert.equal(read.signal.aborted, false);
  await unmount();
  assert.equal(read.signal.aborted, true);
});

test("without the server's page the list reads it once; a failed read offers Try again, which reads once", async () => {
  const { container, unmount } = await mount(list(null));
  try {
    assert.deepEqual(requests, [ENDPOINT], "one read of the first page");
    assert.equal(container.querySelectorAll('[aria-label="Loading thesis"]').length, 3);
    await answer(/feed\?tab=for_you$/, json({ error: { code: "unavailable" } }, 503));
    assert.match(container.textContent, /Couldn’t load theses\./);
    await press(container, "Try again", 2);
    assert.deepEqual(requests, [ENDPOINT, ENDPOINT], "Try again reads once");
    await answer(/feed\?tab=for_you$/, json(feedPage({ next_cursor: null })));
    assert.deepEqual(shown(), ["a:5000:1:0:0", "a:4999:1:0:0"]);
    assert.match(container.textContent, /You’re all caught up\./);
  } finally {
    await unmount();
  }
});

test("a failed page keeps what is shown and says so until the reader tries again", async () => {
  const { container, unmount } = await mount(list(feedPage()));
  try {
    await nearEnd(container);
    await answer(/cursor=cursor-1/, json({}, 500));
    assert.match(container.textContent, /Couldn’t load more theses\. What’s shown above is unchanged\./);
    assert.deepEqual(shown(), ["a:5000:1:0:0", "a:4999:1:0:0"]);
    await press(container, "Try again");
    assert.deepEqual(requests, [`${ENDPOINT}&cursor=cursor-1`, `${ENDPOINT}&cursor=cursor-1`]);
    await answer(/cursor=cursor-1/, json(PAGE_2));
    assert.doesNotMatch(container.textContent, /Couldn’t load/);
  } finally {
    await unmount();
  }
});

test("a profile tab keeps its cached empty answer while a stale read refreshes", async () => {
  const endpoint = "/api/social/profiles/test/theses";
  const node = <FeedList endpoint={endpoint} heading="Thesis" initial={null} nowMs={FIXTURE_NOW} empty={<p>No thesis yet.</p>} />;
  const first = await mount(node);
  assert.match(first.container.textContent!, /Loading theses/);
  assert.doesNotMatch(first.container.textContent!, /No thesis yet/);
  await answer(/profiles\/test\/theses/, json(feedPage({ items: [], next_cursor: null })));
  assert.match(first.container.textContent!, /No thesis yet/);
  assert.equal(first.container.querySelector('section[aria-label="Thesis"] > p')?.textContent, "No thesis yet.", "a custom empty panel owns its layout without a second padded wrapper");
  await first.unmount();
  client.setQueryData(queryKeys.feed.list(endpoint), client.getQueryData(queryKeys.feed.list(endpoint)), { updatedAt: 1 });
  const second = await mount(node, true);
  try {
    assert.match(second.container.textContent!, /No thesis yet/);
    assert.doesNotMatch(second.container.textContent!, /Loading theses/);
    assert.deepEqual(requests, [endpoint], "stale data refreshes in the background");
    await answer(/profiles\/test\/theses/, json(feedPage({ items: [feedItem()], next_cursor: null })));
    assert.doesNotMatch(second.container.textContent!, /No thesis yet/);
    assert.equal(feedItems(client.getQueryData(queryKeys.feed.list(endpoint))).length, 1);
  } finally {
    await second.unmount();
  }
});

test("a profile revisit remembers the selected tab and its answered empty result", async () => {
  const node = <ProfileTabs callsign="tab-audit" holdings={{ kind: "public", name: "Tab", portfolio: { status: "none" } }} nowMs={FIXTURE_NOW} own={false} />;
  const noCalls = { calls: [], track_record: { presales_backed: 0, launched: 0, pnl_usd: null }, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  const first = await mount(node);
  // Calls includes both the public presale record and the feed-backed posts.
  await press(first.container, "Calls");
  await answer(/\/calls/, json(noCalls));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 140)));
  await answer(/\/items/, json(feedPage({ items: [], next_cursor: null })));
  assert.match(first.container.textContent!, /No calls yet/);
  assert.equal(first.container.querySelectorAll("[data-empty-state]").length, 1);
  await first.unmount();
  const second = await mount(node, true);
  try {
    // This test client immediately drops unmounted calls. The fresh feed alone cannot prove both lists empty.
    assert.equal(second.container.querySelector("[data-empty-state]"), null);
    await answer(/\/calls/, json(noCalls));
    assert.match(second.container.textContent!, /No calls yet/);
    assert.equal(button(second.container, "Calls")?.getAttribute("aria-selected"), "true");
    assert.deepEqual(requests.filter(path => path.includes("/items")), [], "the tab reuses the fresh posts");
  } finally {
    await second.unmount();
  }
});

test("Calls keeps a failed read distinct from an empty feed and offers recovery", async () => {
  const { container, unmount } = await mount(<ProfileTabs callsign="calls-error" holdings={{ kind: "public", name: "Tab", portfolio: { status: "none" } }} nowMs={FIXTURE_NOW} own={false} />);
  try {
    await press(container, "Calls");
    await answer(/\/items/, json(feedPage({ items: [], next_cursor: null })));
    assert.doesNotMatch(container.textContent!, /No calls yet|No theses yet/);
    await answer(/\/calls/, json({}, 500));
    assert.match(container.querySelector('[role="alert"]')!.textContent!, /Calls could not load.*Try again/);
    assert.doesNotMatch(container.textContent!, /No calls yet|No theses yet/);
  } finally {
    await unmount();
  }
});

const wallet = "0x" + "e".repeat(64);
const profileNode = (callsign: string, publicTrading: boolean) => <ProfileTabs
  callsign={callsign} publicTrading={publicTrading} trades={{ hidden: false, pnl: { status: "none" } }}
  record={() => <span>Account overview</span>} holdings={null} nowMs={FIXTURE_NOW} own={false} preview
/>;
const salesPage = (callsign: string) => ({
  wallets: [{ wallet: null, callsign, buys: 1, sells: 0, wins: 0, losses: 0 }], trades: [], publicWallets: [wallet], next: null,
});

test("public preview shows one record and the same five tabs after a verified address match", async () => {
  const { PROFILE_PNL } = await import("../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const { container, unmount } = await mount(profileNode("kai", true));
  try {
    await answer(/smart-money/, json(salesPage("kai")));
    await answer(/wallets/, json({ address: wallet, callsign: "kai", coins: [], pnl: PROFILE_PNL }));
    for (let i = 0; i < 20 && container.textContent?.includes("Checking wallet"); i++) await settle();
    assert.equal(container.querySelectorAll('[role="tab"]').length, 5);
    assert.match(container.textContent!, /Blast PnL/);
    assert.doesNotMatch(container.textContent!, /Account overview/);
    assert.equal(container.querySelector('a[href^="/wallet/"]'), null);
    await press(container, "Cards");
    assert.match(container.textContent!, /KSTL/);
    assert.equal(container.querySelectorAll('[role="tabpanel"]').length, 1);
    await press(container, "Positions");
    const empty = container.querySelector("[data-empty-state]");
    assert.match(empty?.textContent ?? "", /No coins in this wallet/);
    assert.ok(empty?.querySelector("svg"));
    await act(async () => { client.setQueryData(queryKeys.wallets.read(wallet, "page"), { address: wallet, callsign: null, coins: [], pnl: PROFILE_PNL }); });
    await settle();
    assert.match(container.textContent!, /Account overview/);
    assert.doesNotMatch(container.textContent!, /Blast PnL|KSTL/);
    assert.equal(container.querySelector("select"), null);
  } finally {
    await unmount();
  }
});

test("a private profile ignores even a well formed stale address list", async () => {
  const { container, unmount } = await mount(profileNode("limited", false));
  try {
    await answer(/smart-money/, json(salesPage("limited")));
    assert.match(container.textContent!, /Account overview/);
    assert.equal(container.querySelector("select"), null);
    assert.equal(requests.some(url => url.includes(wallet)), false);
  } finally {
    await unmount();
  }
});

test("owner can open Trades before the wallet list resolves without losing the tab", async () => {
  const { PROFILE_PNL } = await import("../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const { container, unmount } = await mount(<PnlCardDialog value={({ card, onClose }) =>
    <KitButton onClick={onClose}>Close {card.callsign} {card.asset?.symbol}</KitButton>}>
    <ProfileTabs callsign="solo" publicTrading own record={() => <span data-account>Account overview</span>}
      trades={{ hidden: false, pnl: { status: "ready", value: PROFILE_PNL } }}
      holdings={{ kind: "own", callsign: "solo", pnl: { status: "ready", value: PROFILE_PNL } }} nowMs={FIXTURE_NOW} />
  </PnlCardDialog>);
  try {
    const tab = button(container, "Trades");
    const header = container.querySelector("[data-account]");
    assert.ok(header);
    await press(container, "Trades");
    await answer(/smart-money/, json(salesPage("solo")));
    assert.ok(container.querySelector('[aria-busy="true"][aria-label="Checking wallet"]'));
    assert.equal(container.querySelector("[data-empty-state]"), null);
    await answer(/wallets/, json({ address: wallet, callsign: "solo", coins: [], pnl: PROFILE_PNL }));
    assert.equal(button(container, "Trades"), tab);
    assert.equal(tab?.getAttribute("aria-selected"), "true");
    assert.equal(container.querySelector("[data-account]"), header);
    assert.doesNotMatch(container.textContent!, /Blast PnL/);
    assert.equal(container.querySelector('[aria-label="Profile or trading wallet"]'), null);
    assert.ok(requests.some(url => url.includes(wallet + "/trades?through=" + PROFILE_PNL.wallet_sync.checkpoint)));
    await press(container, "Cards");
    await press(container, "KSTL");
    await press(container, "Close solo KSTL");
    await press(container, "Positions");
    assert.equal(container.querySelector("[data-account]"), header);
    assert.equal(button(container, "Positions")?.getAttribute("aria-selected"), "true");
    assert.match(container.textContent!, /Connect a wallet to see positions/);
  } finally {
    await unmount();
  }
});

test("profile keeps navigation during wallet checks and drops a revoked address on refresh", async () => {
  const other = "0x" + "a".repeat(64);
  const first = salesPage("several");
  const { PROFILE_PNL } = await import("../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const { container, unmount } = await mount(profileNode("several", true));
  try {
    await answer(/smart-money/, json({ ...first, wallets: [...first.wallets, ...first.wallets], publicWallets: [wallet, other] }));
    await press(container, "Launches");
    assert.match(container.textContent!, /Choose a trading wallet/);
    assert.equal(container.querySelector("details summary"), null);
    await press(container, "Trades");
    const picker = container.querySelector("select")!;
    async function select(address: string) {
      await act(async () => {
        picker.focus();
        picker.value = address;
        picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
    }
    await select(wallet);
    await answer(/wallets/, json(null, 503));
    assert.match(container.textContent!, /Retry wallet/);
    assert.equal(dom.document.activeElement, picker);
    await select(other);
    await answer(/wallets/, json({ address: other, callsign: "several", coins: [], pnl: PROFILE_PNL }));
    assert.match(container.textContent!, /Blast PnL/);
    assert.equal(dom.document.activeElement, picker);
    await act(async () => { client.setQueryData(queryKeys.profiles.read("several", "sales"), { ...first, publicWallets: [other] }); });
    await settle();
    assert.deepEqual(Array.from(picker.options, item => item.value), ["", other]);
    await act(async () => { client.setQueryData(queryKeys.profiles.read("several", "sales"), first); });
    await settle();
    assert.match(container.textContent!, /Account overview/);
    assert.deepEqual(Array.from(picker.options, item => item.value), ["", wallet]);
    assert.doesNotMatch(container.textContent!, /Blast PnL/);
  } finally {
    await unmount();
  }
});

test("losing the second wallet restores owner controls and keeps one pinned trade interval", async () => {
  const { PROFILE_PNL } = await import("../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const other = "0x" + "d".repeat(64);
  const callsign = "periodowner";
  const single = salesPage(callsign);
  function screen(start: number) {
    const weekly = { period: "1w" as const, start_ms: start, end_ms: start + 604800000, realized_usd: "12.00",
      unrealized_change_usd: "1.00", total_usd: "13.00", capital_usd: "100.00", daily_usd: [] };
    return <ProfileTabs callsign={callsign} publicTrading own holdings={null} nowMs={FIXTURE_NOW}
      period={{ range: "1w", result: { status: "ready", value: weekly }, setRange() {}, retry() {} }}
      trades={{ hidden: false, pnl: { status: "ready", value: PROFILE_PNL } }}
      record={(_, pin) => <span>Week {pin?.result.status === "ready" ? pin.result.value.start_ms : start}</span>} />;
  }
  const { container, unmount, update } = await mount(screen(100));
  try {
    await press(container, "Trades");
    await answer(/smart-money/, json({ ...single, wallets: [...single.wallets, ...single.wallets], publicWallets: [wallet, other] }));
    assert.match(container.textContent!, /Trade period unavailable/);
    const picker = container.querySelector("select")!;
    await act(async () => {
      picker.value = wallet;
      picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await answer(/wallets/, json({ address: wallet, callsign, coins: [], pnl: PROFILE_PNL }));
    assert.match(container.textContent!, /Blast PnL/);
    await act(async () => { client.setQueryData(queryKeys.profiles.read(callsign, "sales"), single); });
    await settle();
    assert.equal(container.querySelector('[aria-label="Profile or trading wallet"]'), null);
    assert.match(container.textContent!, /Week 100/);
    await press(container, "+ Swaps");
    await update(screen(200));
    assert.match(container.textContent!, /Week 100/);
    await press(container, "Show latest");
    assert.match(container.textContent!, /Week 200/);
  } finally {
    await unmount();
  }
});

test("a public account keeps its priced PnL and pins single-address receipts to the profile cutoff", async () => {
  const { PROFILE_PNL } = await import("../../../test/fixtures/social/profile/pnl-fixtures.ts");
  const account = { ...PROFILE_PNL, history_complete: false, totals: { total_usd: null, realized_usd: null, unrealized_usd: null } };
  const partial = { ...account, assets: account.assets.slice(0, 1), wallet_sync: { ...account.wallet_sync, checkpoint: "9" } };
  const screen = (checkpoint?: string) => <ProfileTabs callsign="record" publicTrading preview own={false} holdings={null}
    nowMs={FIXTURE_NOW} trades={{ hidden: false, pnl: checkpoint ? { status: "ready",
      value: { ...account, wallet_sync: { ...account.wallet_sync, checkpoint } } } : { status: "error" } }}
    record={snapshot => <span>Profile estimate {snapshot.status === "ready" && snapshot.value.wallet_sync.checkpoint}</span>} />;
  const { container, unmount, update } = await mount(screen());
  try {
    await answer(/smart-money/, json(salesPage("record")));
    await answer(/wallets/, json({ address: wallet, callsign: "record", coins: [], pnl: partial }));
    const picker = container.querySelector("select")!;
    assert.equal(picker.value, wallet);
    await update(screen("10"));
    assert.equal(picker.value, "");
    assert.match(container.textContent!, /Profile estimate/);
    assert.match(container.textContent!, /Trades for this wallet only/);
    assert.ok(requests.some(url => url.includes(wallet + "/trades?through=10")));
    await press(container, "+ Swaps");
    await update(screen("10"));
    assert.doesNotMatch(container.textContent!, /Show latest/);
    await update(screen("11"));
    assert.match(container.textContent!, /Profile estimate 10/);
    assert.ok(!requests.some(url => url.includes(wallet + "/trades?through=11")));
    await press(container, "Show latest");
    assert.match(container.textContent!, /Profile estimate 11/);
    assert.ok(requests.some(url => url.includes(wallet + "/trades?through=11")));
    await act(async () => {
      picker.value = wallet;
      picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.doesNotMatch(container.textContent!, /Profile estimate|Partial history/);
    assert.match(container.textContent!, /≈.*\+\$80\.00/);
    assert.ok(requests.some(url => url.includes(wallet + "/trades?through=9")));
    await act(async () => { client.setQueryData(queryKeys.profiles.read("record", "sales"), { ...salesPage("record"), publicWallets: [] }); });
    await settle();
    assert.match(container.textContent!, /Profile estimate/);
    assert.doesNotMatch(container.textContent!, /Trades for this wallet|Blast PnL/);
  } finally {
    await unmount();
  }
});
