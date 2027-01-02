import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { followedFiguresQuery } = await import("../../coin-home/home-client");
const { useHomeTradeHistory } = await import("../use-home-board.ts");
const { usePositionsColumn } = await import("./use-column-list.ts");

const MOON = `0x${"b".repeat(64)}::moon::MOON`;
const LP = `0x${"c".repeat(64)}::pool::LP<${MOON}>`;
const coin = {
  presale_id: null, launch_id: `0x${"a".repeat(64)}`, coin_type: MOON, symbol: "MOON", lifecycle: "live", sale: null, quote: { type: "0x2::sui::SUI" },
  curve: { lifecycle: "live", progress_bps: 1_200, quote_remaining: "1" }, activity: { buyers: 0, sellers: 0, claimers: 0, latest_ms: null },
} as unknown as HomeCoin;

/** The Positions column over one wallet, whose coins the market reads `answer` for. */
async function open(t: TestContext, positions: ReadonlySet<string> | "unavailable", answer: Readonly<{ coins: readonly HomeCoin[]; missing: readonly string[] }> | null) {
  // With an answer in place, a refresh stays open: it must not turn into a failure while the test looks.
  t.mock.method(globalThis, "fetch", () => answer ? new Promise<Response>(() => {}) : Promise.resolve(new Response("{}", { status: 400 })));
  const client = createTestQueryClient();
  if (answer) client.setQueryData(followedFiguresQuery([MOON], "24h").queryKey, { ...answer, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 } } as never);
  let now!: ReturnType<typeof usePositionsColumn>;
  function Column() {
    const tradeHistory = useHomeTradeHistory();
    now = usePositionsColumn({ nowMs: Date.now(), tradeHistory, portfolio: { positions, positionOwner: "0xme", positionPresales: new Map(), heldOf: () => ({ usd: null, worth: "", gain: null }) } });
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  await act(async () => root.render(<QueryProvider client={client}><Column /></QueryProvider>));
  await waitFor(() => !now.list.loading, "the column settles");
  const { list, empty, unlisted } = now;
  return { rows: list.rows.length, loading: list.loading, failed: list.failed, empty, unlisted };
}

test("Positions calls a wallet empty only once it is read and holds nothing", async (t) => {
  assert.deepEqual(await open(t, new Set(), null), { rows: 0, loading: false, failed: false, empty: true, unlisted: 0 });
});

test("Positions counts the coins it cannot show, whether the market or the read leaves them out", async (t) => {
  assert.deepEqual(await open(t, new Set([LP]), null), { rows: 0, loading: false, failed: false, empty: false, unlisted: 1 });
  assert.deepEqual(await open(t, new Set([MOON, LP]), { coins: [coin], missing: [] }), { rows: 1, loading: false, failed: false, empty: false, unlisted: 1 });
  assert.deepEqual(await open(t, new Set([MOON]), { coins: [], missing: [MOON] }), { rows: 0, loading: false, failed: false, empty: false, unlisted: 1 });
});

test("a read that failed is not an empty wallet", async (t) => {
  const refused = await open(t, new Set([MOON]), null);
  assert.deepEqual([refused.failed, refused.empty], [true, false]);
  const unread = await open(t, "unavailable", null);
  assert.deepEqual([unread.failed, unread.empty], [true, false]);
});
