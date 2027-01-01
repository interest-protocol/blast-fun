import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { previewBuy } from "@interest-protocol/blast-sdk/launchpad";
import { curvePoolSummary } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE, tradeFixtureCurve } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { coinKey, type CoinTradeListener } from "#web/components/launchpad/market-stream-hub.ts";
import type { FreshnessSignal } from "#web/components/social/home/feed-freshness.ts";

/* Trades of other people arrive here, as the live socket's hints and the fallback poll send them. */
const signals = new Set<FreshnessSignal>();
const accepts = new Map<FreshnessSignal, (hint: object) => boolean>();
/* The page's own trade stream. */
const streams = new Set<CoinTradeListener>();
Object.assign(globalThis, { __liveCurve: { signals, accepts, streams, coinKey } });
const streamUrl = `data:text/javascript,${encodeURIComponent(`const { streams, coinKey } = globalThis.__liveCurve; export { coinKey };
  export const tabMarketStream = () => ({ observe(_coin, listener) { streams.add(listener); return () => streams.delete(listener); } });`)}`;
const freshnessUrl = `data:text/javascript,${encodeURIComponent(`export const liveFreshness = (_surface, _poll, accepts) => ({ name: "test", subscribe(signal) {
  const { signals, accepts: filters } = globalThis.__liveCurve; signals.add(signal); filters.set(signal, accepts); return () => signals.delete(signal); } });`)}`;
registerHooks({ resolve(specifier, context, next) {
  if (specifier.endsWith("/home/activity-hints.ts") && /use-live-curve\.ts$/.test(context.parentURL ?? "")) return { shortCircuit: true, url: freshnessUrl };
  if (specifier.endsWith("/launchpad/market-stream-hub.ts") && /use-live-curve\.ts$/.test(context.parentURL ?? "")) return { shortCircuit: true, url: streamUrl };
  return next(specifier, context);
} });

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LaunchpadSignerSourceProvider } = await import("../transaction/LaunchpadSignerProvider");
const { CurveTradeProvider, useCurveTrade } = await import("./CurveTradeProvider");
const { useLiveCurve } = await import("./use-live-curve");
const { indicativeEstimate } = await import("./curve-trade-rail-model");
type Session = ReturnType<typeof useCurveTrade>;

/* The clock stands still unless a test moves it, so a busy machine never lets a gap pass by itself. */
const start = Date.now();
let skew = 0;
Date.now = () => start + skew;
const wait = (ms = 5_000) => { skew += ms; };

async function mount(t: TestContext) {
  const fixture = createTradeFixtureChain();
  const signer = fixtureWalletSigner();
  const reads: { n: number; fail?: boolean; hold?: Promise<void>; answer?: unknown; signal?: AbortSignal } = { n: 0 };
  const core = new Proxy(fixture.client.core, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver) as unknown;
    if (typeof value !== "function") return value;
    if (key !== "getObject") return (value as (...a: never[]) => unknown).bind(target);
    return async (request: { objectId: string; signal?: AbortSignal }) => {
      if (request.objectId !== TRADE_LAUNCH_ID) return (value as (r: unknown) => unknown).call(target, request);
      reads.n += 1;
      reads.signal = request.signal;
      const { hold, fail, answer } = reads;
      await hold;
      if (fail) throw new Error("network down");
      return answer ?? (value as (r: unknown) => unknown).call(target, request);
    };
  } });
  const client = new Proxy(fixture.client, { get(target, key, receiver) { return key === "core" ? core : Reflect.get(target, key, receiver); } });
  let session!: Session;
  function Panel({ shown }: { shown: boolean }) {
    session = useCurveTrade();
    useLiveCurve(session, "buy", shown);
    const { curve } = session;
    const input = session.controllers.buy.getState().input;
    return <output data-status={curve.status}>{curve.status === "ok" ? indicativeEstimate(curve.curve, input, "buy")?.receive ?? "" : ""}</output>;
  }
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  const source = { kinds: ["wallet"] as const, current: () => signer, connect: async () => signer };
  const chain = { client: client as never, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  const report = () => {};
  const show = (shown: boolean) => act(async () => root.render(
    <LaunchpadSignerSourceProvider source={source as never}>
      <CurveTradeProvider chain={chain} launchId={TRADE_LAUNCH_ID} report={report}><Panel shown={shown} /></CurveTradeProvider>
    </LaunchpadSignerSourceProvider>,
  ));
  t.after(async () => { await act(async () => root.unmount()); container.remove(); signals.clear(); });
  await show(true);
  const out = () => container.querySelector("output")!;
  await act(async () => { await waitFor(() => out().dataset.status === "ok" && out(), "the first read", 4_000); });
  const flush = () => act(async () => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve)); });
  const type = async (amount: string) => { await act(async () => session.controllers.buy.edit({ ...session.controllers.buy.getState().input, amount })); await show(true); await flush(); };
  /** Someone else's trade, told as the socket tells it. */
  const told = async (coinType = TRADE_MEME_TYPE, cursor = `1:${skew}:0`) => {
    const hint = { atMs: Date.now(), cause: "hint" as const, trade: { coinType, checkpoint: 1, cursor } };
    for (const signal of [...signals]) if (accepts.get(signal)!(hint)) signal(hint);
    await flush();
  };
  const poll = async () => { for (const signal of [...signals]) signal(); await flush(); };
  return { fixture, reads, show, type, told, poll, flush, text: () => out().textContent, status: () => out().dataset.status, session: () => session };
}

const buyBySomeoneElse = (page: Awaited<ReturnType<typeof mount>>) => page.fixture.competingBuy(5_000_000_000n);

test("someone else's trade moves the estimate, and only the estimate", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const [before, reads, { curveGeneration, balances }] = [page.text(), page.reads.n, page.session()];
  assert.ok(before);
  buyBySomeoneElse(page);
  wait();
  await page.told("0x2::other::OTHER");
  assert.equal(page.reads.n, reads, "another coin's trade reads nothing");
  await page.told();
  assert.equal(page.reads.n, reads + 1);
  assert.notEqual(page.text(), before);
  assert.equal(page.session().curveGeneration, curveGeneration, "a refused press still waits for its own read");
  assert.equal(page.session().balances, balances);
});

/** The curve after `spent` more quote, as the page's stream sends it with the trade at checkpoint `at`. */
function pushTrade(at: number, spent: bigint, { lifecycle = "live", historical, launchId = TRADE_LAUNCH_ID }: { lifecycle?: "live" | "migration_ready"; historical?: true; launchId?: string } = {}) {
  const after = previewBuy(tradeFixtureCurve(), spent);
  const summary = { ...curvePoolSummary(lifecycle), pool_id: launchId, pool_key: `blast_curve:${launchId}` };
  const inputs = { ...(curvePoolSummary(lifecycle).inputs as object), meme_reserve: after.memeReserveAfter.toString(), quote_reserve: after.realQuoteReserveAfter.toString() };
  const trade = { cursor: `${at}:0:0:0`, timestampMs: Date.now() };
  for (const stream of [...streams]) stream.trade({ poolKey: summary.pool_key, checkpoint: at, trade, summary: { ...summary, inputs }, historical } as never);
}

test("a trade on the page's stream moves the estimate at once, without a read", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const [before, reads] = [page.text(), page.reads.n];
  wait();
  await act(async () => pushTrade(1, 5_000_000_000n));
  const pushed = page.text();
  assert.notEqual(pushed, before);
  await page.told(TRADE_MEME_TYPE, "1:0:0:0");
  assert.equal(page.reads.n, reads, "the hint of the same trade has nothing to add");
  buyBySomeoneElse(page);
  wait();
  await page.poll();
  assert.equal(page.reads.n, reads + 1, "the poll still checks the node");
  assert.equal(page.text(), pushed, "which says the same");
});

test("a node behind the stream does not take the price back, until the trade has settled", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  buyBySomeoneElse(page);
  await act(async () => pushTrade(1, 50_000_000_000n));
  const pushed = page.text();
  await page.poll();
  assert.equal(page.text(), pushed, "the node answers from before the trade");
  page.fixture.competingBuy(5_000_000_000n);
  wait(3_000);
  await page.poll();
  assert.notEqual(page.text(), pushed, "three seconds later the node is right");
});

test("a trade whose frame was lost shows, though the node told of it while the last one settled", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  await act(async () => pushTrade(1, 5_000_000_000n));
  page.fixture.competingBuy(5_000_000_000n);
  page.fixture.competingBuy(90_000_000_000n);
  wait(1_000);
  await page.poll();
  const pushed = page.text();
  wait(2_000);
  await page.poll();
  assert.notEqual(page.text(), pushed, "the same version, read again once settled");
});

test("a whole refresh from a node behind the stream keeps the pushed price, and the node is asked once the trades stop", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const before = page.text();
  wait();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => pushTrade(1, 5_000_000_000n));
  const pushed = page.text();
  await act(async () => void page.session().refresh());
  await page.flush();
  assert.equal(page.text(), pushed);
  const reads = page.reads.n;
  for (const [count, message] of [[1, "one read confirms the price"], [1, "and no second"]] as const) {
    wait(3_100);
    await act(async () => t.mock.timers.tick(3_100));
    await page.flush();
    assert.equal(page.reads.n, reads + count, message);
    assert.equal(page.text(), before);
  }
});

test("a hint that comes before its trade waits for it, and reads when it never comes", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  const reads = page.reads.n;
  for (const stream of streams) stream.live(true, new Map([[`blast_curve:${TRADE_LAUNCH_ID}`, "live"]]));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await page.told(TRADE_MEME_TYPE, "1:0:0:0");
  await act(async () => pushTrade(1, 5_000_000_000n));
  await act(async () => t.mock.timers.tick(300));
  assert.equal(page.reads.n, reads);
  await page.told(TRADE_MEME_TYPE, "2:0:0:0");
  await act(async () => t.mock.timers.tick(300));
  assert.equal(page.reads.n, reads + 1);
});

test("a slow answer asked before the price settled does not bring the pushed price back", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const before = page.text();
  wait();
  await act(async () => pushTrade(1, 5_000_000_000n));
  let release = () => {};
  page.reads.hold = new Promise<void>((resolve) => { release = resolve; });
  await act(async () => void page.session().refresh());
  page.reads.hold = undefined;
  wait(4_000);
  await page.poll();
  assert.equal(page.text(), before);
  await act(async () => release());
  await page.flush();
  assert.equal(page.text(), before);
});

test("the newest answer shows once the price settled, even when the node asked then is behind it", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const behind = await page.fixture.client.core.getObject({ objectId: TRADE_LAUNCH_ID, include: { content: true } } as never);
  wait();
  await act(async () => pushTrade(1, 5_000_000_000n));
  const pushed = page.text();
  page.fixture.competingBuy(90_000_000_000n);
  await act(async () => void page.session().refresh());
  await page.flush();
  assert.equal(page.text(), pushed);
  page.reads.answer = behind;
  wait(3_000);
  await page.poll();
  assert.notEqual(page.text(), pushed);
});

test("a trade told without its curve just before the price is confirmed still gets both looks", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stream of streams) stream.live(true, new Map([[`blast_curve:${TRADE_LAUNCH_ID}`, "live"]]));
  await act(async () => pushTrade(1, 5_000_000_000n));
  const reads = page.reads.n;
  const pass = async (ms: number) => { wait(ms); await act(async () => t.mock.timers.tick(ms)); await page.flush(); };
  await pass(3_000);
  await page.told(TRADE_MEME_TYPE, "2:0:0:0");
  await pass(300);
  assert.equal(page.reads.n, reads + 1);
  const before = page.text();
  page.fixture.competingBuy(90_000_000_000n);
  await pass(3_000);
  await pass(300);
  assert.equal(page.reads.n, reads + 2);
  assert.notEqual(page.text(), before);
});

test("an older trade's late curve gives way to the newer one the node already told of", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stream of streams) stream.live(true, new Map([[`blast_curve:${TRADE_LAUNCH_ID}`, "live"]]));
  const pass = async (ms: number) => { wait(ms); await act(async () => t.mock.timers.tick(ms)); await page.flush(); };
  page.fixture.competingBuy(90_000_000_000n);
  await page.told(TRADE_MEME_TYPE, "2:0:0:0");
  await pass(300);
  const newest = page.text();
  await pass(400);
  await act(async () => pushTrade(1, 5_000_000_000n));
  assert.notEqual(page.text(), newest);
  let release = () => {};
  page.reads.hold = new Promise<void>((resolve) => { release = resolve; });
  await pass(2_900);
  await pass(200);
  await act(async () => release());
  page.reads.hold = undefined;
  await pass(200);
  await pass(1_000);
  assert.equal(page.text(), newest);
});

test("old trades, trades out of order and a curve that closed bring no price", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  const before = page.text();
  await act(async () => pushTrade(1, 5_000_000_000n, { historical: true }));
  await act(async () => pushTrade(1, 5_000_000_000n, { lifecycle: "migration_ready" }));
  await act(async () => pushTrade(1, 5_000_000_000n, { launchId: `0x${"9".repeat(64)}` }));
  assert.equal(page.text(), before);
  const reads = page.reads.n;
  await page.told();
  assert.equal(page.reads.n, reads + 1, "so their hint reads the node");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => pushTrade(3, 9_000_000_000n));
  const newest = page.text();
  await act(async () => pushTrade(2, 5_000_000_000n));
  t.mock.timers.tick(200);
  await page.flush();
  assert.equal(page.text(), newest);
});

test("a burst draws five times a second and ends on its last trade; a press holds the price", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => pushTrade(1, 1_000_000_000n));
  const first = page.text();
  for (let at = 2; at <= 6; at += 1) await act(async () => pushTrade(at, BigInt(at) * 50_000_000_000n));
  assert.equal(page.text(), first);
  await act(async () => t.mock.timers.tick(200));
  const last = page.text();
  assert.notEqual(last, first);
  const { buy } = page.session().controllers;
  const pressed = { ...buy.getState(), phase: "submitting" };
  t.mock.method(buy, "getState", () => pressed);
  await act(async () => t.mock.timers.tick(200));
  await act(async () => pushTrade(7, 900_000_000_000n));
  assert.equal(page.text(), last);
});

test("without the socket, the poll moves it", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const before = page.text();
  buyBySomeoneElse(page);
  wait();
  await page.poll();
  assert.notEqual(page.text(), before);
});

test("nothing is read without an amount or behind a closed panel, and either catches up", async (t) => {
  const page = await mount(t);
  assert.equal(signals.size, 0, "no amount, no price to keep");
  await page.type("1");
  assert.equal(signals.size, 1);
  const before = page.text();
  await page.show(false);
  assert.equal(signals.size, 0);
  buyBySomeoneElse(page);
  wait();
  await page.show(true);
  await page.flush();
  assert.notEqual(page.text(), before);
  const reads = page.reads.n;
  await page.show(false);
  await page.show(true);
  await page.flush();
  assert.equal(page.reads.n, reads, "a panel reopened at once reads nothing again");
  await page.told();
  assert.equal(page.reads.n, reads, "nor does a trade right after it: that waits for the second between two reads");
});

test("a trade missed while the amount was retyped shows once a second has passed", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  await page.told();
  const before = page.text();
  const reads = page.reads.n;
  await page.type("");
  buyBySomeoneElse(page);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await page.type("1");
  assert.equal(page.reads.n, reads);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
  assert.notEqual(page.text(), before);
});

test("only the side on screen counts, and a finished trade on the other side does not stop it", async (t) => {
  const page = await mount(t);
  const { sell } = page.session().controllers;
  await act(async () => sell.edit({ ...sell.getState().input, amount: "1" }));
  await page.show(true);
  assert.equal(signals.size, 0, "an amount left on the other side reads nothing");
  await page.type("1");
  const before = page.text();
  const sold = { ...sell.getState(), phase: "succeeded" };
  t.mock.method(sell, "getState", () => sold);
  await page.show(true);
  assert.equal(signals.size, 1, "the last sale is over");
  buyBySomeoneElse(page);
  wait();
  await page.told();
  assert.notEqual(page.text(), before);
});

test("a trade told just before that first look is looked for again when the node is behind", async (t) => {
  const page = await mount(t);
  await page.type("1");
  wait();
  await page.told();
  const reads = page.reads.n;
  await page.type("");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await page.type("1");
  await page.told();
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
  buyBySomeoneElse(page);
  const before = page.text();
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 2, "the last trade told gets one more look");
  assert.notEqual(page.text(), before);
});

test("a trade told just before the amount is retyped still gets its second look", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await page.told();
  const reads = page.reads.n;
  await page.type("");
  await page.type("1");
  for (const [count, message] of [[1, "the first look"], [2, "the second look"], [2, "and no third"]] as const) {
    wait();
    t.mock.timers.tick(5_000);
    await page.flush();
    assert.equal(page.reads.n, reads + count, message);
  }
});

test("a read stopped by clearing the amount still owes the trade both looks", async (t) => {
  const page = await mount(t);
  await page.type("1");
  let release = () => {};
  page.reads.hold = new Promise<void>((resolve) => { release = resolve; });
  wait();
  await page.told();
  await page.type("");
  await act(async () => release());
  page.reads.hold = undefined;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reads = page.reads.n;
  wait();
  await page.type("1");
  assert.equal(page.reads.n, reads + 1);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 2);
});

test("a new trade told while the last one waits for its second look gets one too", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  wait();
  await page.told();
  const reads = page.reads.n;
  buyBySomeoneElse(page);
  await page.told();
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
  const before = page.text();
  buyBySomeoneElse(page);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 2);
  assert.notEqual(page.text(), before);
});

test("two trades told together get a second look when the answer may hold only the first", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  wait();
  await page.told();
  const reads = page.reads.n;
  await page.told();
  await page.told();
  buyBySomeoneElse(page);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
  const before = page.text();
  buyBySomeoneElse(page);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 2);
  assert.notEqual(page.text(), before);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 2, "and then waits for the next trade");
});

test("a closed panel stops the read it left out, and reads again when it opens", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const before = page.text();
  let release = () => {};
  page.reads.hold = new Promise<void>((resolve) => { release = resolve; });
  buyBySomeoneElse(page);
  wait();
  await page.told();
  assert.equal(page.reads.signal?.aborted, false);
  await page.show(false);
  assert.equal(page.reads.signal?.aborted, true);
  page.reads.hold = undefined;
  await page.show(true);
  await page.flush();
  assert.notEqual(page.text(), before);
  await act(async () => release());
});

test("trades in a row are read once a second, and the last one shows", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  wait();
  const reads = page.reads.n;
  for (let trade = 0; trade < 8; trade += 1) {
    buyBySomeoneElse(page);
    await page.told();
  }
  assert.equal(page.reads.n, reads + 1);
  const before = page.text();
  wait(999);
  t.mock.timers.tick(999);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
  wait(1);
  t.mock.timers.tick(1);
  await page.flush();
  assert.equal(page.reads.n, reads + 2, "one second later, not at the next poll");
  assert.notEqual(page.text(), before);
});

test("a node that fails rests five seconds, however many trades are told", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const before = page.text();
  page.reads.fail = true;
  wait();
  await page.told();
  const reads = page.reads.n;
  for (let second = 0; second < 4; second += 1) {
    wait(1_000);
    t.mock.timers.tick(1_000);
    await page.told();
  }
  assert.equal(page.reads.n, reads);
  page.reads.fail = false;
  buyBySomeoneElse(page);
  wait(1_000);
  t.mock.timers.tick(1_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
  assert.notEqual(page.text(), before);
});

test("a failed read keeps the price and the panel", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const before = page.text();
  page.reads.fail = true;
  wait();
  await page.told();
  assert.equal(page.status(), "ok");
  assert.equal(page.text(), before);
  page.reads.fail = false;
  buyBySomeoneElse(page);
  wait();
  t.mock.timers.tick(5_000);
  await page.flush();
  assert.notEqual(page.text(), before, "the next read still goes out");
});

test("the rest after a failure holds on the second look and through an amount typed again", async (t) => {
  const page = await mount(t);
  await page.type("1");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  wait();
  await page.told();
  page.reads.fail = true;
  wait(3_000);
  t.mock.timers.tick(3_000);
  await page.flush();
  const reads = page.reads.n;
  wait(1_000);
  t.mock.timers.tick(1_000);
  await page.told();
  await page.type("");
  await page.type("1");
  assert.equal(page.reads.n, reads);
  wait(4_000);
  t.mock.timers.tick(4_000);
  await page.flush();
  assert.equal(page.reads.n, reads + 1);
});

test("an older answer never replaces a newer one, from a re-read or a refresh", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const old = await page.fixture.client.core.getObject({ objectId: TRADE_LAUNCH_ID, include: { content: true } } as never);
  buyBySomeoneElse(page);
  wait();
  await page.told();
  const newer = page.text();
  page.reads.answer = old;
  wait();
  await page.told();
  assert.equal(page.text(), newer);
  let generation = 0;
  await act(async () => { generation = page.session().refresh(); });
  await page.flush();
  assert.equal(page.text(), newer);
  assert.equal(page.session().curveGeneration, generation, "the refresh still counts as answered");
  page.reads.fail = true;
  await act(async () => { page.session().refresh(); });
  await page.flush();
  assert.equal(page.status(), "unavailable");
  page.reads.fail = false;
  await act(async () => { page.session().refresh(); });
  await page.flush();
  assert.equal(page.text(), newer, "nor after a refresh that failed in between");
});

test("a price under review does not move, not even by a read already out", async (t) => {
  const page = await mount(t);
  await page.type("1");
  const before = page.text();
  let release = () => {};
  page.reads.hold = new Promise<void>((resolve) => { release = resolve; });
  buyBySomeoneElse(page);
  wait();
  await page.told();
  const controller = page.session().controllers.buy;
  const editing = controller.getState();
  t.mock.method(controller, "getState", () => ({ ...editing, phase: "signing" }));
  await page.show(true);
  assert.equal(signals.size, 0);
  await act(async () => release());
  await page.flush();
  assert.equal(page.text(), before);
});
