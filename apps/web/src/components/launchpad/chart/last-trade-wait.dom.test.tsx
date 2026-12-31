import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { DrawnSeries } from "./chart-geometry";

const dom = installTestDom();
installNoopCanvas(dom);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { LAST_TRADE_WAIT_MS, useLastTradeWait } = await import("./last-trade-wait.ts");
const { CandlesOnly } = await import("#web/components/charts/kline/chart-coin.ts");
const { usePublishWalletTrades, WalletTradesProvider } = await import("../activity/wallet-trades.tsx");
const { WalletTrades } = await import("../activity/wallet-trades-context.ts");
const { ChartView } = await import("./ChartView.tsx");
const { chartRequest } = await import("./chart-model.ts");

const AT = 1_790_337_600_000;
const candle = (trades: number, bucketStart = AT) => ({ bucketStart, open: "2", high: "2", low: "2", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: "20", buys: trades, sells: 0, trades });
const page = (trades: number) => ({ poolKey: "blast_curve:0x1", source: "curve" as const, venue: "blast_curve" as const, interval: "1d" as const, migration: null, candles: [candle(5, AT - 86_400_000), candle(trades)] });
const series = (trades: number): DrawnSeries[] => [{ source: "curve", page: page(trades) }];
const SEVERAL = series(3), ONE = series(1);
const ROWS = [{ position: "1:0:0:0", kind: "curve_buy" }] as unknown as readonly ActivityRow[], NONE: readonly ActivityRow[] = [];

type Props = Readonly<{ coin?: string; interval?: string; drawn?: DrawnSeries[] | null; quoteUsd?: string | null; listed?: boolean; rows?: readonly ActivityRow[] }>;

function List({ rows }: Readonly<{ rows: readonly ActivityRow[] }>) {
  usePublishWalletTrades(rows);
  return null;
}

function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  /** Every draw decision since the start, so one wrong frame in between shows too. */
  const seen: string[] = [];
  function Probe({ coin = "a", interval = "1d", drawn = SEVERAL, quoteUsd = "1", listed = true }: Props) {
    const waits = useLastTradeWait({ coin, interval, drawn, quoteUsd, listed });
    seen.push(`${coin}:${drawn === null ? "nothing" : waits ? "waits" : "draws"}`);
    return <p>{waits ? "waits" : "draws"}</p>;
  }
  const show = (props: Props) => act(async () => root.render(<WalletTradesProvider deployer={null}><List rows={props.rows ?? NONE} /><Probe {...props} /></WalletTradesProvider>));
  const pass = (ms: number) => act(async () => t.mock.timers.tick(ms));
  return { show, pass, seen, state: () => container.textContent, leave: () => act(async () => root.render(null)) };
}

test("the first draw waits for a list that is in time, and draws once with it", async (t) => {
  const { show, pass, state } = mount(t);
  await show({ drawn: null });
  await show({});
  await pass(LAST_TRADE_WAIT_MS - 1);
  assert.equal(state(), "waits");
  await show({ rows: ROWS });
  assert.equal(state(), "draws");
  await show({ rows: NONE });
  assert.equal(state(), "draws", "a list that goes again hides nothing");
});

test("a page that shows the chart without a trade list draws at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const seen: boolean[] = [];
  function Probe() {
    seen.push(useLastTradeWait({ coin: "a", interval: "1d", drawn: SEVERAL, quoteUsd: "1", listed: true }));
    return null;
  }
  await act(async () => root.render(<WalletTradesProvider deployer={null} listed={false}><Probe /></WalletTradesProvider>));
  assert.ok(seen.length > 0 && seen.every((waits) => !waits));
});

test("a pressed coin's page draws at once after its frame drew the same candles, and the next opening waits again", async (t) => {
  const { show, pass, state, seen, leave } = mount(t);
  const framed = document.body.appendChild(document.createElement("div"));
  const root = createRoot(framed);
  t.after(async () => { await act(async () => root.unmount()); framed.remove(); });
  function Frame() {
    return <p>{useLastTradeWait({ coin: "a", interval: "1d", drawn: SEVERAL, quoteUsd: "1", listed: true }) ? "waits" : "draws"}</p>;
  }
  await act(async () => root.render(<CandlesOnly value={true}><Frame /></CandlesOnly>));
  assert.equal(framed.textContent, "draws", "the frame has no trade list to wait for");
  await act(async () => root.render(null));
  await show({ drawn: null });
  await show({});
  assert.equal(seen.includes("a:waits"), false);
  await leave();
  await show({});
  assert.equal(state(), "waits");
  await pass(LAST_TRADE_WAIT_MS);
  assert.equal(state(), "draws");
});

test("a late or failed list holds the first draw for the limit and no longer", async (t) => {
  const { show, pass, state } = mount(t);
  await show({});
  await pass(LAST_TRADE_WAIT_MS / 2);
  await show({ drawn: series(4) });
  assert.equal(state(), "waits");
  await pass(LAST_TRADE_WAIT_MS / 2);
  assert.equal(state(), "draws", "newer candles do not start the wait again");
  await show({ rows: ROWS });
  assert.equal(state(), "draws");
});

test("nothing waits where the list changes nothing", async (t) => {
  const { show, state, seen } = mount(t);
  await show({ coin: "one trade", drawn: ONE });
  assert.equal(state(), "draws");
  await show({ coin: "in SUI", quoteUsd: null });
  assert.equal(state(), "draws");
  await show({ coin: "no list", listed: false });
  assert.equal(state(), "draws");
  assert.equal(seen.some((entry) => entry.endsWith("waits")), false);
});

test("an interval change never waits, before the first draw or after it", async (t) => {
  const { show, pass, state, seen } = mount(t);
  await show({});
  assert.equal(state(), "waits");
  await show({ interval: "1h" });
  assert.equal(state(), "draws");
  seen.length = 0;
  await show({ interval: "4h", drawn: null });
  await show({ interval: "4h" });
  await pass(LAST_TRADE_WAIT_MS);
  assert.equal(seen.some((entry) => entry.endsWith("waits")), false);
});

test("a coin change during the wait leaves no old timer and draws nothing of the old coin", async (t) => {
  const { show, pass, state, seen, leave } = mount(t);
  await show({ coin: "a" });
  await pass(LAST_TRADE_WAIT_MS - 50);
  await show({ coin: "b", drawn: null });
  await show({ coin: "b" });
  await pass(100);
  assert.equal(state(), "waits", "the first coin's timer is gone");
  await pass(LAST_TRADE_WAIT_MS - 100);
  assert.equal(state(), "draws");
  assert.equal(seen.includes("a:draws"), false);
  await show({ coin: "c" });
  const clear = t.mock.method(window, "clearTimeout");
  await leave();
  assert.ok(clear.mock.callCount() > 0, "and leaving the page stops the wait");
});

test("a coin page keeps the chart's own loading state until the list or the limit, and draws after it", async (t) => {
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const controls = { interval: "1d", range: "all" } as const;
  const show = (rows: readonly ActivityRow[]) => act(async () => root.render(<AppRouterContext value={{ push() {} } as never}><WalletTradesProvider deployer={null}><List rows={rows} />
    <ChartView compact keepContext quoteUsd="1"
      source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
      state={{ key: "1d|all", curve: { state: "available", data: { ...page(3), truncated: false },
        provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: AT, observedAt: AT, lagMs: 0 } }, venue: null, migration: null }}
      controls={controls} request={chartRequest(controls, AT + 60_000)} hidden={[]} pending={false}
      onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
  </WalletTradesProvider></AppRouterContext>));
  await show(NONE);
  assert.ok([...container.querySelectorAll('figure [data-timing-state="pending"]')].some((one) => /Loading price history/.test(one.innerHTML)), "the chart's own loading state");
  assert.equal(container.querySelector("[data-kline-plot]"), null);
  await waitFor(() => container.querySelector("[data-kline-plot]"), "the plot after the limit", 5_000);
});

test("a chart that hydrates after the trade list repeats the server's draw first", async (t) => {
  const { renderToString } = await import("react-dom/server");
  const { hydrateRoot } = await import("react-dom/client");
  const seen: boolean[] = [];
  function Probe() {
    const waits = useLastTradeWait({ coin: "late", interval: "1d", drawn: SEVERAL, quoteUsd: "1", listed: true });
    seen.push(waits);
    return <p>{waits ? "waits" : "draws"}</p>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(<WalletTrades.Provider value={NONE}><Probe /></WalletTrades.Provider>);
  assert.equal(container.textContent, "waits");
  seen.length = 0;
  const errors: unknown[] = [];
  const root = await act(async () => hydrateRoot(container, <WalletTrades.Provider value={ROWS}><Probe /></WalletTrades.Provider>, { onRecoverableError: (error) => errors.push(error) }));
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  assert.deepEqual(errors, [], "the server's HTML is kept");
  assert.equal(seen[0], true);
  assert.equal(container.textContent, "draws", "then the list that is there already is used");
});
