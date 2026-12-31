import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act, useContext } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("#web/components/launchpad/activity/TradeInspection.tsx");
const { ShowOnChart } = await import("#web/components/launchpad/activity/trade-columns.ts");
const { CoinTerminal, CoinTradePlacement } = await import("#web/components/blast-ui/blocks/coin/CoinTerminal.tsx");
const { CoinTradingActivity } = await import("./CoinPageParts.tsx");
const { CoinTradeVisibility, requestTradeMode } = await import("#web/components/blast-ui/blocks/coin/coin-trade-visibility.ts");
const { TradeRow } = await import("#web/components/launchpad/activity/TradeRow.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");

function TradesOf() {
  const show = useContext(ShowOnChart);
  return <button data-show="" onClick={() => show?.({ position: "1", timestampMs: 1, side: "buy" })}>A trade</button>;
}

/** A coin page's chart and table in a window that has, or has not, the room for both side by side. */
async function open({ wide = true } = {}) {
  localStorage.clear();
  window.matchMedia = ((query: string) => ({ matches: query === "(width < 80rem)" && !wide, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient();
  const root = createRoot(page);
  await act(async () => root.render(withQueryClient(client, <CoinTerminal coin={{ key: "pico", coinType: "0x1::pico::PICO", iconUrl: null, symbol: "PICO" }} identity="Pico" meta={{ addresses: null, chips: null }} price="$1" foot={null} returns={{}} chart="Chart" overview={null}
    activity={<CoinTradingActivity coin defaultTab="trades" trades={<p>A trade</p>} holders={<p>A holder</p>} top={<p>A trader</p>} />} />)));
  return {
    page,
    tabs: () => [...page.querySelectorAll('[role="tab"]')].map(tab => tab.textContent),
    /** Presses a control that gives its place to another, and waits for that one to have the focus. */
    press: async (label: string, next: string) => {
      await act(async () => page.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
      await waitFor(() => dom.document.activeElement?.getAttribute("aria-label") === next, `the focus on ${next}`);
    },
    edge: (label: string) => page.querySelector<HTMLElement>(`[role="separator"][aria-label="${label}"]`)!,
    async close() { await act(async () => root.unmount()); client.clear(); page.remove(); },
  };
}

test("trades move beside the chart and back, once on the page, and the device remembers it", async () => {
  const { page, tabs, press, close } = await open();
  assert.deepEqual(tabs(), ["Trades", "Top traders", "Holders"]);
  await press("Move trades beside the chart", "Move trades under the chart");
  assert.deepEqual(tabs(), ["Top traders", "Holders"], "the table keeps the other tabs");
  assert.equal(page.querySelector('[data-coin-chart] [aria-label="Trades"] [data-activity-panel]')?.textContent, "A trade");
  assert.equal(page.textContent!.split("A trade").length - 1, 1 + page.textContent!.split("A trader").length - 1);
  assert.equal(localStorage.getItem("blast.tradesBeside"), "true");
  assert.equal(dom.document.activeElement?.getAttribute("aria-label"), "Move trades under the chart", "the focus moves with them");
  await press("Move trades under the chart", "Move trades beside the chart");
  assert.deepEqual(tabs(), ["Trades", "Top traders", "Holders"]);
  assert.equal(page.querySelector('[role="tab"][aria-selected="true"]')?.textContent, "Trades");
  assert.equal(localStorage.getItem("blast.tradesBeside"), "false");
  await close();
});

test("a window with no room for both keeps the trades in the table", async () => {
  const { page, tabs, close } = await open({ wide: false });
  assert.equal(page.querySelector("[data-move-trades]"), null);
  assert.deepEqual(tabs(), ["Trades", "Top traders", "Holders"]);
  await close();
});

test("an edge resizes by drag and by key, keeps the size on release, and a double click gives the page's own back", async () => {
  const { page, press, edge, close } = await open();
  await press("Move trades beside the chart", "Move trades under the chart");
  const list = page.querySelector<HTMLElement>('[aria-label="Trades"]')!;
  list.getBoundingClientRect = () => ({ width: 320, height: 500 }) as DOMRect;
  const grip = edge("Resize the trades");
  grip.setPointerCapture = () => {};
  const point = (type: string, clientX: number) => act(async () => {
    const event = new window.MouseEvent(type, { bubbles: true, clientX, button: 0 });
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
    grip.dispatchEvent(event);
  });
  await point("pointerdown", 500);
  await point("pointermove", 420);
  assert.equal(page.style.getPropertyValue("--trades-width"), "25rem");
  assert.equal(localStorage.getItem("blast.tradesWidth"), null, "not remembered until it is let go");
  await point("pointerup", 420);
  assert.equal(localStorage.getItem("blast.tradesWidth"), "25");
  assert.equal(edge("Resize the trades").getAttribute("aria-valuenow"), "25");
  await act(async () => { grip.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
  assert.equal(localStorage.getItem("blast.tradesWidth"), "21", "one step from the size it has");
  await act(async () => { grip.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })); });
  assert.equal(page.style.getPropertyValue("--trades-width"), "");
  assert.equal(localStorage.getItem("blast.tradesWidth"), "null");
  await close();
});

const onPhone = () => {
  localStorage.clear();
  window.matchMedia = ((query: string) => ({ matches: /max-width: 7\d\dpx|width < 80rem|max-width: 1024px/.test(query), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
};

test("a phone's table opens from the tabs in the dock, and Chart or Esc puts it away", async () => {
  onPhone();
  const page = dom.document.createElement("div");
  page.dataset.blastUi = page.dataset.coinPage = "";
  dom.document.body.append(page);
  const client = createTestQueryClient();
  const root = createRoot(page);
  await act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} dev={null}>
    <div data-coin-chart=""><p data-kline-plot="" tabIndex={0} /></div>
    <CoinTradingActivity coin defaultTab="trades" trades={<TradesOf />} holders={<p>A holder</p>} />
    <CoinTradePlacement sheet={({ children }) => <div hidden>{children}</div>} execution={<input aria-label="Amount" />} symbol="PICO" />
  </TradeInspection>)));
  const dock = page.querySelector<HTMLElement>("[data-coin-trade-dock]")!;
  const tab = (name: string) => [...dock.querySelectorAll<HTMLElement>('[role="tab"]')].find(item => item.textContent === name)!;
  const selected = () => dock.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null;
  assert.equal(page.querySelectorAll('[role="tablist"]').length, 1, "the tabs stand in the dock only");
  assert.deepEqual([selected(), page.dataset.coinTable], [null, undefined], "the chart opens first");
  await act(async () => tab("Holders").click());
  assert.deepEqual([selected(), page.dataset.coinTable], ["Holders", "open"]);
  const chart = [...dock.querySelectorAll("button")].find(button => button.textContent === "Chart")!;
  await act(async () => chart.click());
  assert.deepEqual([selected(), page.dataset.coinTable], [null, undefined]);
  await waitFor(() => dom.document.activeElement?.hasAttribute("data-kline-plot"), "the focus on the chart");
  await act(async () => tab("Trades").click());
  await act(async () => { tab("Trades").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  assert.equal(page.dataset.coinTable, undefined);
  await act(async () => tab("Trades").click());
  const filters = page.querySelector<HTMLElement>('[aria-label="Filters"]')!;
  await act(async () => { filters.focus(); filters.click(); });
  await waitFor(() => dom.document.querySelector("[role=dialog]"), "the filters' own sheet");
  await act(async () => { filters.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  assert.equal(page.dataset.coinTable, "open", "Esc under the filters' own sheet closes only that");
  await act(async () => page.querySelector<HTMLElement>("[data-show]")!.click());
  assert.equal(page.dataset.coinTable, undefined, "a trade shown on the chart uncovers it");
  await act(async () => root.unmount());
  client.clear();
  page.remove();
});

test("a link to one trade opens a phone on its table, and the browser's Back puts away one opened by a press", async (t: TestContext) => {
  onPhone();
  const page = dom.document.createElement("div");
  page.dataset.blastUi = page.dataset.coinPage = "";
  dom.document.body.append(page);
  const client = createTestQueryClient();
  let root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); });
  const show = (linked: boolean) => act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} dev={null}>
    <CoinTradingActivity coin linked={linked} defaultTab="trades" trades={<TradesOf />} holders={<p>A holder</p>} />
    <CoinTradePlacement sheet={({ children }) => <div hidden>{children}</div>} execution={<input aria-label="Amount" />} symbol="PICO" />
  </TradeInspection>)));
  const button = (name: string) => [...page.querySelectorAll<HTMLElement>('[role="tab"], button')].find(item => item.textContent === name)!;
  const entries = window.history.length;
  await show(true);
  assert.equal(page.dataset.coinTable, "open");
  assert.equal(window.history.length, entries, "Back still leaves the page it was opened on");
  await act(async () => button("Chart").click());
  assert.equal(page.dataset.coinTable, undefined);
  await act(async () => root.unmount());
  root = createRoot(page);
  await show(false);
  await act(async () => button("Holders").click());
  assert.equal(page.dataset.coinTable, "open");
  await act(async () => window.history.back());
  await waitFor(() => page.dataset.coinTable === undefined, "the chart after Back");
});

test("under an open trader the ticket counts as out of sight, and Set a limit gives it its place back", async (t: TestContext) => {
  localStorage.clear();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient();
  const root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const Ticket = () => <output>{useContext(CoinTradeVisibility) ? "seen" : "covered"}</output>;
  await act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} dev={null}>
    <ol><TradeRow entering={false} leaving={false} big={false} position="1" side="buy" value="$2" usd="2" at={null} did={null} coins={{ atoms: "1", decimals: 0, symbol: "PICO" }} paid={null} profile={{ callsign: "nova", avatarUrl: null, sharesPortfolio: false }} wallet={"0x" + "1".repeat(64)} tags={[]} timestampMs={100} digest={null} explorer={null} /></ol>
    <CoinTradePlacement sheet={({ children }) => <div hidden>{children}</div>} execution={<Ticket />} symbol="PICO" />
  </TradeInspection>)));
  const ticket = () => [page.querySelector("output")?.textContent, page.querySelector("[data-side-panel]") !== null];
  await waitFor(() => page.querySelector("output"), "the ticket");
  assert.deepEqual(ticket(), ["seen", false]);
  await act(async () => page.querySelector<HTMLElement>("ol button[aria-expanded]")!.click());
  assert.deepEqual(ticket(), ["covered", true]);
  await act(async () => requestTradeMode({ mode: "limit", side: "buy" }));
  assert.deepEqual(ticket(), ["seen", false]);
});
