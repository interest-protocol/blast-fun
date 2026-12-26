import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import type { MarketStreamHub as Hub } from "#web/components/launchpad/market-stream-hub.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installLiveSocket } from "#web/test/fixtures/lib/live-socket.testing.ts";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./KLineCoinChart.tsx");
const { MinTrade } = await import("./marker-filter.ts");
const { ChartCoin } = await import("./chart-coin.ts");
const { ChartFirstMarks, FIRST_MARKS_WAIT_MS, useFirstMarksOnce } = await import("./first-marks.ts");
const { ChartTradesFrom } = await import("./sized-trades.ts");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { WalletTradesProvider, usePublishWalletTrades } = await import("#web/components/launchpad/activity/wallet-trades.tsx");

const CETUS = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
const HOUR = 3_600_000;
const START = Math.floor(Date.now() / HOUR) * HOUR - 47 * HOUR;
const COIN = `0x${"3".repeat(64)}::froggy::FROGGY`;
const POOL = `cetus:0x${"f".repeat(64)}`;
const SOURCES: DrawnSeries[] = [{ source: "venue", page: { poolKey: POOL, venue: "cetus", source: "venue", interval: "1h", migration: null,
  candles: Array.from({ length: 48 }, (_, bar) => ({ bucketStart: START + bar * HOUR, open: "100", high: "104", low: "96", close: "101", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 1, trades: 2 })) } }];
const FROM = { source: { coinType: COIN }, expected: null, pools: [POOL] };
const row = (id: number, bar: number) => ({
  position: `${id}:0:0:0`, actor: `0x${id.toString(16).padStart(64, "0")}`, timestampMs: START + bar * HOUR + 60_000, kind: "venue_buy", volumeUsd: "500", labels: [],
  amounts: { quote: 500_000_000_000n, meme: 1_000_000_000n },
}) as unknown as ActivityRow;
const ROWS = [row(1, 4), row(2, 22), row(3, 40)];
const NO_ROWS: readonly ActivityRow[] = [];

function Published({ rows, answered }: Readonly<{ rows: readonly ActivityRow[]; answered: boolean }>) {
  usePublishWalletTrades(rows, null, true, answered);
  return null;
}

function openChart(t: TestContext) {
  for (const [side, size] of [["clientWidth", 1_000], ["offsetWidth", 1_000], ["clientHeight", 460], ["offsetHeight", 460]] as const) t.mock.getter(dom.window.HTMLElement.prototype, side, () => size);
  type Listener = Parameters<Hub["observe"]>[1];
  const listeners = new Set<Listener>();
  const socket = installLiveSocket();
  t.mock.method(MarketStreamHub.prototype, "observe", (_coin: string, next: Listener) => { listeners.add(next); return () => listeners.delete(next); });
  // The wider list answers only when the test says so.
  const list = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    /\/trades\?/.test(String(input)) ? list.promise : new Response(null, { status: 404 }));
  // The longest wait ends when the test says so, however slow the machine.
  let last = { run: () => {}, ms: Infinity };
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number, ...rest: unknown[]) => {
    if (!new Error().stack?.includes("first-marks.ts") || !ms) return real(run, ms, ...rest);
    last = { run, ms };
    return 0;
  }) as typeof setTimeout);
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    socket.restore();
  });
  function Page({ rows, size, answered }: Readonly<{ rows: readonly ActivityRow[]; size: string; answered: boolean }>) {
    return <ChartFirstMarks value={useFirstMarksOnce()}><Published rows={rows} answered={answered} />
      <ChartCoin value={COIN}><KLineCoinChart key={size} sources={SOURCES} interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders /></ChartCoin>
    </ChartFirstMarks>;
  }
  const show = (rows: readonly ActivityRow[], { size = "a", answered = true } = {}) => act(async () => root.render(withQueryClient(client,
    <WalletTradesProvider deployer={null}><MinTrade value={{ value: 100, set() {} }}><ChartTradesFrom value={FROM}><Page rows={rows} size={size} answered={answered} /></ChartTradesFrom></MinTrade></WalletTradesProvider>)));
  const marks = () => [...container.querySelectorAll<HTMLElement>("[data-traders]")];
  const seen = () => marks().filter(mark => !mark.closest("[data-held]")).length;
  const counts = new Set<number>();
  const watch = new dom.window.MutationObserver(() => { if (seen()) counts.add(seen()); });
  watch.observe(container, { subtree: true, childList: true, attributes: true });
  t.after(() => watch.disconnect());
  return {
    show, marks, seen,
    shown: () => [...counts],
    deadline: () => last,
    bars: () => init(container.querySelector<HTMLElement>("[data-kline-plot]")!)?.getDataList().length,
    live: () => act(async () => { for (const listener of listeners) listener.live(true); }),
    /** The wider list, with a trade of its own in each of `at`. */
    answer: async (at: readonly number[]) => {
      const provenance = { ...CETUS.provenance, observed_ms: Date.now(), timestamp_ms: Date.now(), lag_ms: 0 };
      await act(async () => { list.resolve(Response.json({ ...CETUS, provenance, trades: at.map((bar, index) => ({ ...CETUS.trades[0], cursor: `${50 + index}:0:0:0`, timestamp_ms: START + bar * HOUR + 60_000, volume_usd: "700", trader: `0x${"9".repeat(64)}` })), searched_to: null })); await settleQueries(client); });
    },
  };
}

test("the first marks wait one second at most, while the candles stand", async (t) => {
  const { show, marks, seen, bars, live, deadline } = openChart(t);
  await show(NO_ROWS, { answered: false });
  assert.equal(bars(), 48, "the candles never wait");
  await show(ROWS);
  await live();
  await waitFor(() => marks().length === 3, "the marks, laid out", 3_000);
  assert.equal(seen(), 0, "the wider list never answers");
  assert.ok(deadline().ms <= FIRST_MARKS_WAIT_MS);
  await act(async () => deadline().run());
  await waitFor(() => seen() === 3, "the marks", 3_000);

  await show([...ROWS, row(4, 31)]);
  await waitFor(() => marks().length === 4, "a later trade's mark", 3_000);
  assert.equal(seen(), 4, "marks on screen never hide again");
  await show(ROWS, { size: "b" });
  await waitFor(() => marks().length > 0, "the marks of another candle size", 3_000);
  assert.equal(seen(), marks().length, "another candle size waits for nothing");
});

test("the marks show at once with the last answer's trades among them", async (t) => {
  // No clock ends this wait: only the answers can.
  const { show, marks, seen, shown, live, answer } = openChart(t);
  await show([ROWS[0]!], { answered: false });
  await live();
  await waitFor(() => marks().length === 1, "a live trade's mark, laid out", 3_000);
  assert.equal(seen(), 0, "a live trade is not the page's list");
  await show(ROWS);
  await waitFor(() => marks().length === 3, "the list's marks, laid out", 3_000);
  assert.equal(seen(), 0, "the wider list is still on its way");
  await answer([31]);
  await waitFor(() => seen() > 0, "the marks", 3_000);
  assert.deepEqual(shown(), [4], "nobody saw fewer than all of them");
});
