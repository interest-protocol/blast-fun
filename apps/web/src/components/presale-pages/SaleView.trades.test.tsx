import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";

import type { HomeThreadPage } from "@blast/core/web/contracts/home.ts";
import { socialHomeActivityPath } from "@blast/core/web/contracts/home.ts";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { installTestDom, recordAnimations, testEvent, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { installLiveSocket, LIVE_TICKET_PATH, liveTicket, type FakeLiveSocket } from "../../../test/fixtures/lib/live-socket.testing.ts";
import { fixtureDetail, FIXTURE_NOW } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { infraProvenanceFixture } from "../../../../../packages/server/test/fixtures/modules/launchpad-contract/fixtures.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { SaleView } = await import("./SaleView");
const { askTradesAgain } = await import("#web/components/launchpad/activity/pad-trades.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");

const ID = "0xeb9dce118d582bb2ed3e5cb7da316ed0afc6365a5eeb0e20184fb32d3f533944";
const address = "0x" + "1".repeat(64);
const digest = "B".repeat(44);
const activityPath = socialHomeActivityPath(ID, "24h", null, undefined, true);
// "Hide trades under $1" starts on: the read asks the server to leave dust out.
const filteredPath = socialHomeActivityPath(ID, "24h", null, undefined, true, 1);

function tradePage(checkpoint: number): HomeThreadPage {
  const at = FIXTURE_NOW + (checkpoint - 100) * 1_000;
  const kind = checkpoint === 102 || checkpoint === 104 ? "trade_sell" : "trade_buy";
  const short = checkpoint === 100 ? "0x1111…1111" : "0x2222…2222";
  return {
    presale_id: ID,
    coin_type: null,
    participants: [{
      key: `w:${address}`,
      actor: { type: "address", address, short },
      followers: null,
      buys: null,
      sells: null,
      commits: null,
      claims: null,
      latest_ms: at,
      latest_kind: kind,
      events_total: 1,
      events: [{
        activity_id: `${checkpoint}:0:4294967295:0`,
        entry_id: `a:${checkpoint}:0:4294967295:0`,
        kind,
        occurred_at_ms: at,
        digest: checkpoint > 100 ? digest : null,
        quote: checkpoint > 100 ? {
          quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
          atoms: "1234567890", usd: checkpoint === 101 ? "1000.00" : checkpoint >= 105 ? "0.999" : "2.00", usd_complete: true,
        } : null,
        tokens: "1000000000",
        refund: null,
        has_why: false,
      }],
    }],
    totals: {
      scope: "pool", window: "24h", from_ms: at - 86_400_000, to_ms: at,
      participants: 1, events: 1, buyers: Number(kind === "trade_buy"), sellers: Number(kind === "trade_sell"), backers: 0, claimers: 0,
      bought: [], sold: [], committed: [], latest_ms: at,
    },
    next_cursor: null,
    window: "24h",
    clock_ms: FIXTURE_NOW + 2_000,
    as_of: { checkpoint, timestamp_ms: at, lag_ms: 0 },
  };
}

/*
 * No outer `timeout` here, and none on any test that mounts a React root: an abandoned body keeps
 * running, its `act` scopes interleave with the next test's, and React stops flushing for the rest of
 * the file. `test/no-dom-test-timeout.test.ts` holds the rule.
 *
 * This test freezes `performance.now` so the page under test sees a fixed clock. `waitFor` and
 * `settleQueries` read a reference to the real one taken at module load, so their budgets survive that.
 * A bare `await` on a socket promise has no budget at all, which is why the reconnects below go through
 * `reopenedSocket`: a page that stops reconnecting has to fail by name, not hang. Leave a wait here
 * unbounded and the outer timeout becomes the only bound, which is how this file would earn one back.
 */
async function selectTrades(container: HTMLElement) {
  const tab = container.querySelector<HTMLButtonElement>('[role="tab"][id$="-trades"]');
  assert.ok(tab);
  await act(async () => tab.dispatchEvent(testEvent("click")));
}

// Each test is a visit of its own: a sale reopens with the tab and the switch it was left with.
test.beforeEach(() => window.history.replaceState(null, ""));

test("confirmed presale trades update the list and headline without a read, including with Holders selected", async (t) => {
  t.mock.method(Math, "random", () => 0);
  /** The socket the page reopens, under a budget: a bare await on this promise would hang for ever. */
  const reopenedSocket = async (pending: Promise<FakeLiveSocket>) => {
    let opened: FakeLiveSocket | undefined;
    void pending.then((socket) => { opened = socket; });
    return waitFor(() => opened, "the socket the page reopens after a resync");
  };

  let now = FIXTURE_NOW;
  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", () => ({ top: 4, bottom: 26, left: 4, right: 80 }));
  t.mock.method(Date, "now", () => now);
  t.mock.method(performance, "now", () => now);
  let reconnected: ((socket: FakeLiveSocket) => void) | undefined;
  const live = installLiveSocket((socket) => { if (socket.query.has("presale")) reconnected?.(socket); });
  const streams = live.sockets;
  const animations = recordAnimations();
  let latestCheckpoint = 100;
  let pollCanSeeLatest = false;
  // While set, a read of every trade waits for it: the list is between two sizes.
  let holdUnfiltered: Promise<void> | null = null;
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === LIVE_TICKET_PATH) return liveTicket();
    if (!path.startsWith(activityPath)) return new Response(null, { status: 404 });
    reads.push(path);
    if (holdUnfiltered && !path.includes("min_trade_usd")) await holdUnfiltered;
    const target = Number(path.match(/&at=(\d+)$/)?.[1] ?? 100);
    const page = tradePage(pollCanSeeLatest ? latestCheckpoint : Math.min(target, latestCheckpoint));
    // The server leaves trades under the floor out of the participants, never the totals.
    const dust = Number(page.participants[0]!.events![0]!.quote?.usd ?? 1) < 1;
    return Response.json(path.includes("min_trade_usd=1") && dust ? { ...page, participants: [] } : page);
  });

  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function settle() { return act(async () => settleQueries(client)); }

  try {
    const fixture = fixtureDetail("kstl");
    const detail = { ...fixture, presale: { ...fixture.presale, presale_id: ID, phase: "trading" as const } };
    await act(async () => root.render(withQueryClient(client, <SaleView detail={detail} viewerEntry={null} nowMs={FIXTURE_NOW} />)));
    await selectTrades(container);
    await waitFor(() => streams.length === 1, "the market socket");
    const source = streams[0];
    assert.equal(source!.query.get("presale"), ID);
    const emitTrade = (checkpoint: number, presaleId = ID, quoteType = CREATE_SUI_QUOTE_TYPE, stream = source) => {
      const row = tradePage(checkpoint).participants[0]!.events![0]!;
      return act(async () => stream?.emit("presale", {
        type: "presale_trade", presale_id: presaleId, cursor: row.activity_id, kind: row.kind,
        timestamp_ms: now, actor: "0x" + "2".repeat(64), digest,
        coin_atoms: row.tokens, quote_atoms: row.quote!.atoms, quote_type: quoteType, usd: row.quote!.usd,
      }));
    };
    const panel = () => container.querySelector('section[aria-label="Trading activity"] [role="tabpanel"]:not([hidden])')?.textContent;
    const chart = container.querySelector('[aria-label="Price chart"]');
    assert.ok(chart);
    const headline = container.querySelector('[data-chart-last-trade="headline"]');
    assert.ok(headline);
    const status = () => headline.querySelector('[role="status"]')?.textContent;
    assert.equal(status(), "", "history never announces a trade");
    assert.equal(chart.querySelector("[data-chart-last-trade]:not([data-chart-last-trade=\"headline\"])"), null);
    assert.equal(container.querySelector('[data-coin-chart-header] button[aria-label="Sound"]'), null);
    const chartCues = () => animations.all.filter(({ target, timing }) =>
      target.closest("[data-solid-activity]") && timing.duration === 570);
    assert.equal(chartCues().length, 0, "history cannot flash");
    assert.match(panel() ?? "", /0x1111…1111/);
    await act(async () => {
      source?.emit("hint", { type: "hello", provenance: infraProvenanceFixture({ deployment_fingerprint: null }) });
      source?.emit("hint", { type: "pong", presale_checkpoint: 100 });
    });
    await settle();
    const readsAfterConnect = reads.length;
    now += 6_000;
    await emitTrade(101, address);
    await settle();
    assert.match(panel() ?? "", /0x1111…1111/, "the stream rejects another presale");
    now += 6_000;
    await emitTrade(101);
    await act(async () => {
      source?.emit("hint", { type: "activity", activity_id: "101:0:4294967295:0", kind: "trade_buy", presale_id: ID, timestamp_ms: now });
    });
    await settle();
    // The trade tape paces entries independently of the query cache and headline.
    await waitFor(() => /0x2222…2222/.test(panel() ?? ""), "the new buy, without remounting the page");
    assert.equal(headline.firstElementChild?.textContent, "Last trade", "the amount says what it is");
    assert.equal(headline.querySelector('[data-solid-activity="buy"]')?.textContent, "Buy 1.23\u00a0SUI");
    assert.equal(status(), "New large buy");
    assert.equal(chartCues().length, 1);
    assert.ok(animations.all.some(({ target, timing }) =>
      target.matches('ol[aria-label="Recent trades"]') && timing.duration === 280), "the new row slides into the tape");
    animations.finishAll();
    const newestRow = container.querySelector('ol[aria-label="Recent trades"] > li');
    assert.ok(newestRow?.querySelector('[aria-label*="for 1.23456789 SUI"]'), "the exact fill retains the quote’s decimals");
    assert.equal(newestRow?.querySelector('a[title$="View transaction"]')?.getAttribute("href"), `https://suiscan.xyz/mainnet/tx/${digest}`);
    assert.equal(reads.length, readsAfterConnect, "the wallet trade and its matching hint require no new read");

    now += 6_000;
    await emitTrade(101);
    assert.equal(chartCues().length, 1, "a duplicate cannot replay the cue");

    const holders = container.querySelector<HTMLButtonElement>('[role="tab"][id$="-holders"]');
    assert.ok(holders);
    await act(async () => holders.dispatchEvent(testEvent("click")));
    await settle();
    assert.equal(holders.getAttribute("aria-selected"), "true");
    const readsAfterLeaving = reads.length;
    now += 6_000;
    await emitTrade(102, ID, `0x${"4".repeat(64)}::other::OTHER`);
    await settle();
    assert.equal(reads.length, readsAfterLeaving, "Holders keeps the live cue without another read");
    assert.equal(headline.querySelector("[data-solid-activity]"), null, "an unknown quote cannot supply an amount");
    assert.match(status() ?? "", /sell/i);
    assert.equal(status(), "New sell");
    assert.equal(chartCues().length, 1);
    const trades = container.querySelector<HTMLButtonElement>('[role="tab"][id$="-trades"]');
    assert.ok(trades);
    await act(async () => trades.dispatchEvent(testEvent("click")));
    await settle();
    // The trade tape paces entries independently of the query cache and headline.
    await waitFor(() => container.querySelector('ol[aria-label="Recent trades"] > li')?.getAttribute("data-side") === "sell",
      "the live sell at the top of Trades after switching back from Holders");
    assert.equal(chartCues().length, 1, "opening Trades cannot replay the sell cue");

    now += 6_000;
    latestCheckpoint = 103;
    await act(async () => {
      source?.emit("hint", { type: "activity", activity_id: "103:0:4294967295:0", kind: "trade_buy", presale_id: ID, timestamp_ms: now });
    });
    await settle();
    assert.equal(reads.at(-1), `${filteredPath}&at=103`, "a hint without a trade frame still fetches");
    assert.equal(chartCues().length, 2, "the hint-only fallback still cues the buy");

    now += 6_000;
    latestCheckpoint = 104;
    pollCanSeeLatest = true;
    const next = new Promise<FakeLiveSocket>(resolve => { reconnected = resolve; });
    await act(async () => {
      source?.emit("resync");
      const resumed = await reopenedSocket(next);
      resumed.emit("hint", { type: "hello", provenance: infraProvenanceFixture({ deployment_fingerprint: null }) });
      resumed.emit("hint", { type: "pong", presale_checkpoint: 104 });
    });
    await settle();
    assert.equal(headline.querySelector("[data-solid-activity]")?.getAttribute("data-solid-activity"), "sell");
    assert.equal(chartCues().length, 2, "the catch-up read is quiet");
    assert.equal(status(), "New buy", "the catch-up sell cannot replace the live announcement");

    now += 6_000;
    latestCheckpoint = 105;
    await emitTrade(105, ID, CREATE_SUI_QUOTE_TYPE, await next);
    await settle();
    assert.equal(container.querySelector('ol[aria-label="Recent trades"] > li')?.getAttribute("data-side"), "sell", "a sub-dollar live buy stays hidden");
    const historyStream = new Promise<FakeLiveSocket>(resolve => { reconnected = resolve; });
    await act(async () => {
      (await next).emit("resync");
      const resumed = await reopenedSocket(historyStream);
      resumed.emit("hint", { type: "hello", provenance: infraProvenanceFixture({ deployment_fingerprint: null }) });
      resumed.emit("hint", { type: "pong", presale_checkpoint: 105 });
    });
    await settle();
    assert.equal(reads.at(-1), `${filteredPath}&at=104`, "the history read asks for trades of a dollar or more, pinned to the newest one shown");
    // The read listed the whole window and no trade, and the totals count one: every trade is under $1.
    assert.match(panel() ?? "", /These trades are all under \$1/, "a window of only small trades says so");
    // A burst of dust neither takes the list nor costs a read.
    const readsBeforeDust = reads.length;
    now += 6_000;
    const history = await historyStream;
    await emitTrade(106, ID, CREATE_SUI_QUOTE_TYPE, history);
    await act(async () => {
      history.emit("hint", { type: "activity", activity_id: "106:0:4294967295:0", kind: "trade_buy", presale_id: ID, timestamp_ms: now });
    });
    await settle();
    assert.equal(reads.length, readsBeforeDust, "a dust trade's hint asks for no read");
    assert.match(panel() ?? "", /These trades are all under \$1/);
    const show = [...container.querySelectorAll("button")].find((button) => button.textContent === "Show small trades");
    assert.ok(show);
    let release = () => {};
    holdUnfiltered = new Promise<void>((resolve) => { release = resolve; });
    await act(async () => show.click());
    assert.ok(!reads.at(-1)?.includes("min_trade_usd"), "any size reads every trade");
    assert.ok(container.querySelector('button[aria-label="Smallest trade: Any size"]'), "the size menu says what is read");
    assert.equal(document.activeElement, container.querySelector('[data-activity-panel="trades"]'), "focus stays in the list, not the page body");
    assert.doesNotMatch(panel() ?? "", /No trades|all under/, "the held list claims nothing");
    assert.match(panel() ?? "", /Reading trades/, "it holds the empty state's place");
    assert.equal([...container.querySelectorAll("button")].some((button) => button.textContent === "Show small trades"), false, "no button offers what is loading");
    holdUnfiltered = null;
    release();
    await settle();
    assert.equal(container.querySelector('ol[aria-label="Recent trades"] > li')?.getAttribute("data-side"), "buy", "the small trade shows");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    live.restore();
  }
});

test("a missed sale trade catches up quietly and the next admitted trade enters the tape once", async (t) => {
  t.mock.method(Date, "now", () => FIXTURE_NOW + 5_000);
  const live = installLiveSocket();
  const animations = recordAnimations();
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); live.restore(); container.remove(); });
  let checkpoint = 100;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input) === LIVE_TICKET_PATH) return liveTicket();
    return String(input).startsWith(activityPath) ? Response.json(tradePage(checkpoint)) : new Response(null, { status: 404 });
  });
  const fixture = fixtureDetail("kstl");
  const detail = { ...fixture, presale: { ...fixture.presale, presale_id: ID, phase: "trading" as const } };
  await act(async () => root.render(withQueryClient(client, <SaleView detail={detail} viewerEntry={null} nowMs={FIXTURE_NOW} />)));
  await selectTrades(container);
  await act(async () => settleQueries(client));
  const enters = () => animations.all.filter(({ target, timing }) => target.matches('ol[aria-label="Recent trades"]') && timing.duration === 280).length;
  assert.match(container.querySelector('ol[aria-label="Recent trades"]')?.textContent ?? "", /0x1111…1111/);
  checkpoint = 102;
  await act(async () => { await client.invalidateQueries(); await settleQueries(client); });
  assert.match(container.querySelector('ol[aria-label="Recent trades"]')?.textContent ?? "", /Sell/);
  assert.equal(enters(), 0, "the background snapshot replaces the tape silently");
  const socket = await waitFor(() => live.sockets[0], "the market socket");
  await act(async () => {
    socket.emit("hint", { type: "hello", provenance: infraProvenanceFixture({ deployment_fingerprint: null }) });
    socket.emit("hint", { type: "pong", presale_checkpoint: 102 });
  });
  const event = tradePage(103).participants[0]!.events![0]!;
  const frame = { type: "presale_trade", presale_id: ID, cursor: event.activity_id, kind: event.kind,
    timestamp_ms: event.occurred_at_ms, actor: address, digest, coin_atoms: event.tokens, quote_atoms: event.quote!.atoms,
    quote_type: CREATE_SUI_QUOTE_TYPE, usd: event.quote!.usd };
  await act(async () => socket.emit("presale", frame));
  await act(async () => socket.emit("presale", frame));
  assert.equal(enters(), 1, "the first live fill enters once");
});

/** A sale page whose trade reads `answer` serves; its market socket is connected and caught up at checkpoint 100. */
async function mountSale(t: TestContext, answer: (path: string) => Response | Promise<Response>, ownWallet?: string, /** The newest trades with what each was to its trader. */ facts?: () => Response) {
  // An earlier test's server had no such list, which the tab remembers for a while.
  askTradesAgain();
  t.mock.method(Date, "now", () => FIXTURE_NOW + 5_000);
  const live = installLiveSocket();
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); live.restore(); container.remove(); });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === LIVE_TICKET_PATH) return liveTicket();
    if (facts && /\/pads\/coins\/[^/]+\/trades/.test(path)) return facts();
    return path.startsWith(activityPath) ? answer(path) : new Response(null, { status: 404 });
  });
  const fixture = fixtureDetail("kstl");
  const detail = { ...fixture, presale: { ...fixture.presale, presale_id: ID, phase: "trading" as const } };
  const page = (visit: number) => <SaleView key={visit} detail={detail} viewerEntry={null} nowMs={FIXTURE_NOW} />;
  const account = { callsign: "kai", avatar_url: null, wallets: [{ address: ownWallet }] } as never;
  const view = (visit: number) => withQueryClient(client, ownWallet === undefined ? page(visit)
    : <SocialViewerProvider signedIn sessionIdentity="did:kai" callsign="kai"><SocialAccountContext value={{ status: "ready", account, refresh() {} }}>{page(visit)}</SocialAccountContext></SocialViewerProvider>);
  await act(async () => root.render(view(0)));
  await selectTrades(container);
  await act(async () => settleQueries(client));
  const socket = await waitFor(() => live.sockets[0], "the market socket");
  await act(async () => {
    socket.emit("hint", { type: "hello", provenance: infraProvenanceFixture({ deployment_fingerprint: null }) });
    socket.emit("hint", { type: "pong", presale_checkpoint: 100 });
  });
  return {
    container,
    client,
    /** Leaves the sale and comes back to it, with the same cache. */
    revisit: async () => { await act(async () => root.render(view(1))); await selectTrades(container); },
    settle: () => act(async () => settleQueries(client)),
    panel: () => container.querySelector('section[aria-label="Trading activity"] [role="tabpanel"]:not([hidden])')?.textContent ?? "",
    list: () => container.querySelector<HTMLElement>('[data-activity-panel="trades"]'),
    button: (name: string) => [...container.querySelectorAll("button")].find((button) => button.textContent === name),
    async emit(checkpoint: number, usd: string, actor = address) {
      await act(async () => socket.emit("presale", {
        type: "presale_trade", presale_id: ID, cursor: `${checkpoint}:0:4294967295:0`, kind: "trade_buy",
        timestamp_ms: FIXTURE_NOW + 4_000, actor, digest, coin_atoms: "1000", quote_atoms: "1000",
        quote_type: CREATE_SUI_QUOTE_TYPE, usd,
      }));
      // The query tells its observers on a later macrotask: let the list hear of the trade before asserting.
      await act(async () => settleQueries(client));
    },
  };
}

/** A sale's page with no listed trade: `traders` people traded in the window, all of it left out of the rows. */
function quietPage(traders: number): HomeThreadPage {
  const page = tradePage(100);
  return { ...page, participants: [], totals: { ...page.totals, participants: traders, events: traders, buyers: traders, sellers: 0 } };
}

test("a graduated sale keeps the holder list and map available when linked wallets cannot load", async (t) => {
  const sale = await mountSale(t, () => Response.json(quietPage(0)));
  const holders = sale.container.querySelector<HTMLButtonElement>('[role="tab"][id$="-holders"]')!;
  await act(async () => holders.click());
  const panel = sale.container.querySelector('[data-activity-panel="holders"]')!;
  const views = panel.querySelector('[aria-label="Holders view"]')!;
  assert.equal(views.querySelector('[aria-pressed="true"], [aria-checked="true"]')?.textContent, "List");
  const [list, map] = views.querySelectorAll("button");
  const listBody = panel.querySelector("[data-holders-list]");
  assert.ok(listBody);
  await act(async () => map!.click());
  await sale.settle();
  assert.ok(panel.querySelector("[data-holders-map]"));
  assert.ok(panel.contains(listBody) && listBody.hasAttribute("hidden"));
  await selectTrades(sale.container);
  await act(async () => holders.click());
  assert.ok(panel.querySelector("[data-holders-map]"), "the selected view survives tab changes");
  await act(async () => list!.click());
  assert.equal(panel.querySelector("[data-holders-map]"), null);
  assert.ok(panel.contains(listBody) && !listBody.hasAttribute("hidden"));
});

test("a streamed trade under a cent never marks a quiet sale as traded; a small one does", async (t) => {
  const sale = await mountSale(t, () => Response.json(quietPage(0)));
  assert.match(sale.panel(), /No trades in the last 24 hours/);
  await sale.emit(101, "0.001");
  assert.match(sale.panel(), /No trades in the last 24 hours/, "a trade no list shows cannot be offered");
  await sale.emit(102, "0.50");
  assert.match(sale.panel(), /These trades are all under \$1/, "a small trade is one tap away");
  assert.ok(sale.button("Show small trades"));
});

test("a small trade the list hides is kept for the chart when it is the viewer's own, and only then", async (t) => {
  const sale = await mountSale(t, () => Response.json(quietPage(0)), address);
  // The test client drops data no chart is reading.
  sale.client.setQueryDefaults(["blast", "me", "kept-chart-trades"], { gcTime: Infinity });
  const kept = () => sale.client.getQueriesData<readonly { id: string; usd: number }[]>({ queryKey: ["blast", "me", "kept-chart-trades"] }).flatMap(([, trades]) => trades ?? []);
  await sale.emit(101, "0.50", `0x${"2".repeat(64)}`);
  assert.deepEqual(kept(), []);
  await sale.emit(102, "0.50");
  assert.deepEqual(kept().map(({ id, usd }) => [id, usd]), [["102:0:4294967295:0", 0.5]]);
});

test("a first read that fails says so with its code and a way to try again", async (t) => {
  const sale = await mountSale(t, () => new Response(null, { status: 500 }));
  assert.match(sale.panel(), /Trades couldn’t load/);
  assert.ok(sale.button("Try again"));
  assert.match(sale.container.querySelector('section[aria-label="Trading activity"] [role="tabpanel"]:not([hidden]) [role="alert"] .err-code')?.textContent ?? "", /Code: /, "the failure carries its code");
});

test("Try again after a failed first read keeps the keyboard in the list while it reads", async (t) => {
  let fail = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  t.after(() => release());
  const sale = await mountSale(t, async () => {
    if (fail) return new Response(null, { status: 500 });
    await held;
    return Response.json(quietPage(1));
  });
  const again = sale.button("Try again");
  assert.ok(again);
  fail = false;
  again.focus();
  await act(async () => again.click());
  assert.equal(document.activeElement, sale.list(), "focus stays in the list, not the page body");
  assert.match(sale.panel(), /Reading trades/, "the read holds its place");
  assert.match(sale.container.querySelector('section[aria-label="Trading activity"] [role="tabpanel"]:not([hidden]) [role="status"] .heldBody[aria-hidden="true"] .err-code')?.textContent ?? "", /Code: /,
    "the pending box keeps the failure's code line, unseen, so the panel holds its height");
  release();
  await sale.settle();
});

test("an automatic re-read after a failed first read holds the failure's place", async (t) => {
  let fail = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  t.after(() => release());
  const sale = await mountSale(t, async () => {
    if (fail) return new Response(null, { status: 500 });
    await held;
    return Response.json(quietPage(1));
  });
  assert.match(sale.panel(), /Trades couldn’t load/);
  fail = false;
  // A freshness hint (or a focus refetch) reads again without the trader touching anything.
  await act(async () => { void sale.client.refetchQueries({ queryKey: queryKeys.home.presaleTrades(ID, null).slice(0, 4) }); });
  await waitFor(() => /Reading trades/.test(sale.panel()) && !/Trades couldn’t load/.test(sale.panel()), "the re-read view");
  assert.match(sale.container.querySelector('section[aria-label="Trading activity"] [role="tabpanel"]:not([hidden]) [role="status"] .heldBody[aria-hidden="true"] .err-code')?.textContent ?? "", /Code: /,
    "the pending box keeps the failure's code line, hidden, so the panel holds its height");
  assert.match(readFileSync(new URL("../launchpad/activity/Activity.module.css", import.meta.url), "utf8"), /\.heldBody \{ visibility: hidden; \}/,
    "the held line is hidden outright: .err-code sets its own colour, so a transparent colour would not hide it");
  release();
  await sale.settle();
});

test("coming back to a sale whose read failed earlier opens on the full skeleton", async (t) => {
  let fail = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  t.after(() => release());
  const sale = await mountSale(t, async () => {
    if (fail) return new Response(null, { status: 500 });
    await held;
    return Response.json(quietPage(1));
  });
  assert.match(sale.panel(), /Trades couldn’t load/);
  fail = false;
  await sale.revisit();
  assert.match(sale.panel(), /Reading trades/);
  release();
  await sale.settle();
});

test("after Show small trades, a failed read keeps the keyboard in the list", async (t) => {
  const sale = await mountSale(t, (path) => path.includes("min_trade_usd=1") ? Response.json(quietPage(1)) : new Response(null, { status: 500 }));
  // Every trade of the window is under $1, and the read listed the whole window: say so.
  assert.match(sale.panel(), /These trades are all under \$1/);
  const show = sale.button("Show small trades");
  assert.ok(show);
  await act(async () => show.click());
  await sale.settle();
  assert.match(sale.panel(), /Trades couldn’t load/);
  assert.ok(sale.button("Try again"));
  assert.equal(document.activeElement, sale.list(), "focus stays in the list, not the page body");
});

// Fails if what a wallet holds stands beside its trade once nobody could say for six minutes that it is still nobody's.
test("a sale's trade of nobody's says what the wallet holds only while the feed can be read", async (t) => {
  let down = false;
  const sale = await mountSale(t, () => down ? new Response(null, { status: 500 }) : Response.json(tradePage(101)), undefined, () => Response.json({ next_before: null, trades: [{
    cursor: "101-0-0", timestamp_ms: FIXTURE_NOW + 1_000, digest, venue: "curve", trader: address, side: "buy", quote_amount: "1234567890", coin_amount: "1000000000",
    amount_usd: "1000.00", action: "buy_more", sold_bps: null, held: "5000000000", labels: [], history_known: true,
  }] }));
  await waitFor(() => /0x1111.*holds/.test(sale.panel()), "what the wallet holds");
  down = true;
  const at = Date.now() + 361_000;
  t.mock.method(Date, "now", () => at);
  await waitFor(() => !/holds/.test(sale.panel()), "it to go");
  assert.match(sale.panel(), /0x1111.*\$1K/s, "the trade stays");
});

// Fails if a name the feed gave a trade stands on, in the list or on the chart, while the feed cannot say it again.
for (const search of [false, true]) test(`a name on a sale's trade goes${search ? " from the search" : ""} once the feed could not be read for six minutes`, async (t) => {
  const page = tradePage(101), actor = { type: "account" as const, callsign: "nova", display_name: null, avatar_url: null, x_handle: null, verified: false, path: "/@nova" };
  let down = false;
  const sale = await mountSale(t, () => down ? new Response(null, { status: 500 })
    : Response.json({ ...page, participants: page.participants.map((entry) => ({ ...entry, actor })) }));
  assert.match(sale.panel(), /nova/);
  if (search) {
    await act(async () => sale.container.querySelector<HTMLElement>('button[aria-label="Find a trader"]')!.click());
    for (const [name, found] of [["someone", /No matching trades/], ["nova", /nova.*\$1K/s]] as const) {
      const field = sale.container.querySelector<HTMLInputElement>('input[aria-label^="Find a trader"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, name);
        field.dispatchEvent(testEvent("input"));
      });
      await waitFor(() => found.test(sale.panel()), `what looking for ${name} finds`);
    }
  }
  down = true;
  const at = Date.now() + 361_000;
  t.mock.method(Date, "now", () => at);
  if (search) {
    await waitFor(() => /No matching trades/.test(sale.panel()), "the name to find nothing any more");
    return;
  }
  await waitFor(() => !/nova/.test(sale.panel()), "the name to go");
  assert.match(sale.panel(), /Unknown trader.*\$1K/s, "the trade stays");
  assert.doesNotMatch(sale.container.innerHTML, /nova/, "nor in anything the page does not draw");
});
