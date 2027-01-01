import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { askTradesAgain, EVERY_TRADE } = await import("./pad-trades.ts");
const { useTradeFacts, useTradePages } = await import("./use-pad-trades.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

const wallet = "0x" + "2".repeat(64), other = "0x" + "3".repeat(64);
/** One fill of the same transaction, at this place in it. */
const fill = (event: number, more: object = {}) => ({
  cursor: `9-1-${event}`, timestamp_ms: 9_000, digest: "d9", venue: "curve", trader: wallet, side: "buy", quote_amount: "10", coin_amount: "100",
  amount_usd: "50.00", action: "buy_more", sold_bps: null, held: String(event * 100), labels: [], history_known: true, ...more,
});
type Listed = Parameters<ReturnType<typeof useTradeFacts>>[0];

/** What each listed trade is said to have left its wallet with, where the server has these. */
async function heldAfter(t: TestContext, trades: readonly object[], listed: readonly Listed[]) {
  askTradesAgain();
  t.mock.method(globalThis, "fetch", async () => Response.json({ trades, next_before: null }));
  const client = createTestQueryClient(), root = createRoot(dom.document.createElement("div") as unknown as Element);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); askTradesAgain(); });
  let held: (string | null)[] = [];
  function Probe() {
    const factsAt = useTradeFacts("0x" + "1".repeat(64), true, "9:1:9:0", null, 0);
    held = listed.map(trade => factsAt(trade)?.held?.n.toString() ?? null);
    return null;
  }
  await act(async () => { root.render(withQueryClient(client, <Probe />)); });
  await act(async () => settleQueries(client));
  return held;
}

const trade = (position: string, more: Partial<Listed> = {}) => ({ position, digest: "d9", side: "buy", wallet, atoms: "100", ...more }) as const;

// Fails if a trade is taken for the one that another list has in its place: this list has each one event later.
test("where two lists place a transaction's trades one event apart, each keeps what is its own", async t => {
  const held = await heldAfter(t, [fill(3, { coin_amount: "7" }), fill(2, { trader: other }), fill(1, { side: "sell" })],
    [trade("9:1:2:0", { atoms: "7" }), trade("9:1:1:0", { wallet: other }), trade("9:1:3:0", { side: "sell" }), trade("9:1:1:0", { digest: "d8" }), trade("9:1:2:0", { wallet: null, atoms: "7" })]);
  assert.deepEqual(held, ["300", "200", "100", null, "300"]);
});

test("of two trades that differ in nothing but their place, neither says what it was", async t => {
  assert.deepEqual(await heldAfter(t, [fill(2), fill(1)], [trade("9:1:2:0"), trade("9:1:1:0")]), [null, null]);
});

// Fails if a trade whose figures our own route left out is read again and again for them.
for (const [withheld, again] of [[true, false], [false, true]] as const) test(`the newest trade ${withheld ? "of a private portfolio is not read again" : "is read again until what it was is worked out"}`, async t => {
  askTradesAgain();
  t.mock.method(globalThis, "fetch", async () => Response.json({ trades: [fill(1, { action: null, held: null, history_known: null, ...(withheld && { withheld }) })], next_before: null }));
  const client = createTestQueryClient(), root = createRoot(dom.document.createElement("div") as unknown as Element);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); askTradesAgain(); });
  function Probe() {
    useTradePages("0x" + "1".repeat(64), EVERY_TRADE, { enabled: true, head: "9:1:1:0", limit: 5 });
    return null;
  }
  await act(async () => { root.render(withQueryClient(client, <Probe />)); });
  await act(async () => settleQueries(client));
  const [query] = client.getQueryCache().getAll(), every = query!.observers[0]!.options.refetchInterval as (asking: typeof query) => number | false;
  assert.equal(every(query) !== false, again);
});

// Fails if an older page joins whichever search is on screen when it lands: both go on from the same trade, and the first
// one's end would be the second one's.
test("an older page of one search never joins another with the same newest trades", async t => {
  askTradesAgain();
  const sent = Promise.withResolvers<void>(), late = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (!new URL(String(input), "https://blast.test").searchParams.has("before")) return Response.json({ trades: [fill(2)], next_before: "9-1-2" });
    sent.resolve();
    return late.promise;
  });
  const client = createTestQueryClient(), root = createRoot(dom.document.createElement("div") as unknown as Element);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); askTradesAgain(); });
  let shown: ReturnType<typeof useTradePages>;
  function Probe({ side }: Readonly<{ side?: "buy" }>) {
    shown = useTradePages("0x" + "1".repeat(64), side ? { ...EVERY_TRADE, asked: { side } } : EVERY_TRADE, { enabled: true, head: "9:1:2:0", limit: 1 });
    return null;
  }
  const show = async (side?: "buy") => {
    await act(async () => { root.render(withQueryClient(client, side ? <Probe side={side} /> : <Probe />)); });
    await waitFor(() => !shown.standIn && shown.older.load, "the search's own first page");
  };
  await show("buy");
  await act(async () => { shown.older.load!(); await sent.promise; });
  await show();
  await act(async () => { late.resolve(Response.json({ trades: [], next_before: null })); await late.promise; });
  await act(async () => settleQueries(client));
  assert.equal(shown!.rows?.length, 1);
  assert.ok(shown!.older.load, "the second search still goes on");
});
