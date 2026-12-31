import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { isTradeUnderDollar } from "./small-trades.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";

const dom = installTestDom();
const { act, useContext, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeFilters } = await import("./TradeFilters.tsx");
const { TradeRow } = await import("./TradeRow.tsx");
const { useFillFilter, usePublishTrades } = await import("./trade-view.ts");
const { CompactTradeList, useTradeVisibility } = await import("./CompactTradeList.tsx");
const { CoinSidePanel } = await import("#web/components/blast-ui/blocks/coin/side-panel.ts");
const { ChartCandles, ChartMoment, ChartTrader } = await import("../chart/chart-focus.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");

const wallet = "0x" + "1".repeat(64), other = "0x" + "2".repeat(64);
const names = new Map([[wallet, "nova"], [other, "mika"]]);
type Row = Readonly<{ position: string; address: string; usd: string }>;
const trade = (position: string, address = wallet, usd = "2"): Row => ({ position, address, usd });
const facts = (row: Row): TradeRowFacts => ({
  position: row.position, side: "buy", value: "$" + row.usd, usd: row.usd, at: null, did: null, coins: { atoms: "1", decimals: 0, symbol: "PICO" }, paid: null,
  profile: { callsign: names.get(row.address)!, avatarUrl: null }, wallet: row.address, tags: row.address === other ? ["whale"] : [],
  timestampMs: 100, digest: null, explorer: null,
});

function Tape({ rows }: Readonly<{ rows: readonly Row[] }>) {
  const filter = useFillFilter((row: Row) => ({
    ...row, id: row.position, callsign: names.get(row.address), timestampMs: 100, side: "buy", atoms: "1", decimals: 0, labels: facts(row).tags,
  }));
  usePublishTrades(rows, facts);
  const visibility = useTradeVisibility(rows, undefined, isTradeUnderDollar, filter);
  return <CompactTradeList visibility={visibility} side={() => "buy"} usd={row => row.usd} sample={rows.map(row => row.usd)} columns={{ worth: "MC", symbol: "PICO" }}>
    {(row, state) => <TradeRow key={row.position} {...state} {...facts(row)} />}
  </CompactTradeList>;
}

/** The trade box's column: it holds the open trader over the box, whose typed amount stays. */
function TradeBox() {
  const side = useContext(CoinSidePanel);
  const place = side?.place;
  useEffect(() => { place?.(true); return () => place?.(false); }, [place]);
  return <div data-pin="">{side?.panel}<input aria-label="Amount" /></div>;
}
const Chart = () => <output>{JSON.stringify([useContext(ChartMoment)?.position ?? null, useContext(ChartTrader)?.fills.map(fill => fill.id) ?? null, useContext(ChartMoment)?.request ?? null])}</output>;

async function page(t: TestContext, { box = false }: { box?: boolean } = {}) {
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname !== TRADER_PROFILES_PATH) return new Response(null, { status: 404 });
    const asked = JSON.parse(url.searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    return Response.json(Object.fromEntries(asked.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, { callsign: names.get(address)!, avatarUrl: null }])));
  });
  const container = dom.document.createElement("div");
  // Where the page's windows open.
  container.dataset.blastUi = "";
  dom.document.body.append(container);
  const client = createTestQueryClient();
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = (rows: readonly Row[], extra: React.ReactNode = null) => act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} dev={wallet}>
    <Chart /><TradeFilters active /><div data-activity-panel="trades" tabIndex={0}><Tape rows={rows} /></div>{box && <TradeBox />}{extra}
  </TradeInspection>)));
  const button = (label: string, inside: ParentNode = dom.document) => {
    const found = [...inside.querySelectorAll<HTMLButtonElement>("button, [role=radio]")].find(node => (node.getAttribute("aria-label") ?? node.textContent) === label);
    assert.ok(found, label);
    return found;
  };
  return {
    container, render, button, port: () => container.querySelector<HTMLElement>("[data-activity-panel]")!,
    press: (node: HTMLElement) => act(async () => { node.focus(); node.click(); }),
    ids: () => [...container.querySelectorAll("[data-activity-panel] li")].map(row => row.getAttribute("data-stat")),
    who: (row: number) => container.querySelectorAll<HTMLButtonElement>("[data-activity-panel] li button[aria-expanded]")[row]!,
    chart: () => JSON.parse(container.querySelector("output")!.textContent!),
    scroll: (top: number) => act(async () => { const port = container.querySelector("[data-activity-panel]")!; port.scrollTop = top; port.dispatchEvent(new dom.window.Event("scroll")); }),
  };
}

const rows = [trade("3"), trade("2", other), trade("1", wallet, "0.20")];
const next = [trade("5"), trade("4", other), ...rows];

test("rows stay under a pointer that aims at one, and go on once it rests or leaves", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { container, render, ids, press, button } = await page(t);
  const point = (type: string) => act(async () => {
    const event = new dom.window.MouseEvent(type, { bubbles: true, relatedTarget: type === "pointerout" ? container : null });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    container.querySelector("ol li")!.dispatchEvent(event);
  });
  await render(rows);
  await point("pointermove");
  await render(next);
  assert.deepEqual(ids(), ["3", "2"], "what was aimed at is still there");
  assert.ok(button("↑ 2 new trades"));
  await act(async () => t.mock.timers.tick(2_100));
  assert.deepEqual(ids(), ["5", "4", "3", "2"], "a pointer left on the list does not stop it");
  await point("pointermove");
  await render([trade("6"), ...next]);
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  await point("pointerout");
  assert.deepEqual(ids(), ["6", "5", "4", "3", "2"]);
  await point("pointermove");
  await render([trade("7"), trade("6"), ...next]);
  await press(button("↑ 1 new trade"));
  assert.deepEqual(ids(), ["7", "6", "5", "4", "3", "2"], "asking for the newest shows them at once");
});

test("the list goes on at the top, and holds still for a reader further down", async t => {
  const { render, ids, scroll, press, button, port } = await page(t);
  await render(rows);
  await render(next);
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  await scroll(115);
  await render([trade("7"), trade("6"), ...next]);
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  await press(button("↑ 2 new trades"));
  assert.equal(port().scrollTop, 0);
  assert.deepEqual(ids(), ["7", "6", "5", "4", "3", "2"]);
});

test("a filter shows in the row, comes off in one press, and gives the reader their place back", async t => {
  const { render, ids, scroll, press, button, port } = await page(t);
  await render(next);
  await scroll(115);
  await press(button("Whales"));
  assert.equal(port().scrollTop, 0);
  assert.deepEqual(ids(), ["4", "2"]);
  assert.equal(button("Whales").getAttribute("aria-pressed"), "true");
  await press(button("Whales"));
  assert.equal(port().scrollTop, 115);
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
  assert.throws(() => button("Snipers"), "a filter with nobody behind it is not offered");
  await press(button("Sells"));
  await press(button("Clear filters"));
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
});

test("finding someone shows every size of their trades and nobody else's", async t => {
  const { container, render, ids, press, button } = await page(t);
  await render(next);
  await press(button("Find a trader"));
  const field = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  assert.equal(dom.document.activeElement, field);
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await type("@nov");
  await waitFor(() => ids().length === 3, "only the trader looked for");
  assert.deepEqual(ids(), ["5", "3", "1"]);
  await press(button("Clear the search"));
  assert.deepEqual(ids(), ["5", "4", "3", "2"]);
});

test("a trader opens in the trade box's place, keeps the typed amount, and closes four ways", async t => {
  const { container, render, press, button, who, chart } = await page(t, { box: true });
  await render(rows);
  const amount = container.querySelector<HTMLInputElement>('input[aria-label="Amount"]')!;
  amount.value = "25";
  const open = () => container.querySelector('[data-pin] section[aria-label^="Trader"]')?.getAttribute("aria-label") ?? null;
  await press(who(0));
  assert.equal(open(), "Trader nova");
  assert.equal(who(0).getAttribute("aria-expanded"), "true");
  assert.equal([...container.querySelectorAll("[data-pin] section button")].some(node => /^(Buy|Sell)$/.test(node.textContent ?? "")), false, "no Buy or Sell button in it");
  await waitFor(() => chart()[1]?.join() === "3,1", "the chart to get this trader's trades");
  await press(button("Back to trade"));
  assert.equal(open(), null);
  assert.equal(dom.document.activeElement, who(0), "focus returns to the name that opened it");
  assert.equal(chart()[1], null);
  await press(who(0));
  await press(who(1));
  assert.equal(open(), "Trader mika", "another name swaps the panel");
  await press(who(1));
  assert.equal(open(), null, "the same name closes it");
  await press(who(1));
  await act(async () => { dom.document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  assert.equal(open(), null, "and so does Esc");
  assert.equal(container.querySelector('input[aria-label="Amount"]'), amount, "the trade box was never rebuilt");
  assert.equal(amount.value, "25");
});

test("with no trade box beside the chart the trader opens as a sheet", async t => {
  const { render, press, who } = await page(t);
  await render(rows);
  await press(who(1));
  const sheet = () => [...dom.document.querySelectorAll('[role="dialog"]')].map(node => node.textContent).join();
  await waitFor(() => /mika/.test(sheet()), "the trader's sheet", 3_000);
  assert.match(sheet(), /Whale\./, "a tag's meaning needs no hover on a phone");
});

test("pressing the rest of a row asks the chart for that trade, again on a second press", async t => {
  const { container, render, press, chart } = await page(t);
  await render(rows);
  const spot = container.querySelector<HTMLButtonElement>('li[data-stat="2"] button[aria-label$="Show on chart"]')!;
  await press(spot);
  assert.equal(chart()[0], "2");
  const first = chart()[2];
  await press(spot);
  assert.notEqual(chart()[2], first, "a chart that has moved since goes back to it");
});

test("one candle's trades: offered only by a chart that can answer, and off again in one press", async t => {
  const { container, render, press, button, ids } = await page(t);
  const chart: { candles: React.ContextType<typeof ChartCandles> } = { candles: null };
  function CandleChart() {
    const candles = useContext(ChartCandles), offer = candles?.offer;
    useEffect(() => { chart.candles = candles; }, [candles]);
    useEffect(() => offer?.(), [offer]);
    return null;
  }
  await render(rows);
  await press(button("Filters"));
  assert.throws(() => button("One candle on the chart"));
  await press(button("Show trades"));
  await render(rows, <CandleChart />);
  await press(button("Filters"));
  await press(button("One candle on the chart"));
  assert.equal(chart.candles!.asked, true);
  await act(async () => chart.candles!.show(200, 60_199));
  assert.equal(chart.candles!.asked, false);
  assert.deepEqual(ids(), [], "every trade here is older than that candle");
  const chip = [...container.querySelectorAll("button")].find(node => /^Candle /.test(node.textContent ?? ""))!;
  await press(chip);
  assert.deepEqual(ids(), ["3", "2"]);
});
