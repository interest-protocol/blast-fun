import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinTerminal } = await import("#web/components/blast-ui/blocks/coin/CoinTerminal.tsx");
const { CoinTradingActivity } = await import("./CoinPageParts.tsx");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");

/** A coin page's chart and table in a window that has, or has not, the room for both side by side. */
async function open({ wide = true } = {}) {
  localStorage.clear();
  window.matchMedia = ((query: string) => ({ matches: query === "(width < 80rem)" && !wide, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient();
  const root = createRoot(page);
  await act(async () => root.render(withQueryClient(client, <CoinTerminal identity="Pico" metadata={null} price="$1" foot={null} returns={{}} chart="Chart" overview={null}
    activity={<CoinTradingActivity coin defaultTab="trades" trades={<p>A trade</p>} holders={<p>A holder</p>} top={<p>A trader</p>} />} />)));
  return {
    page,
    tabs: () => [...page.querySelectorAll('[role="tab"]')].map(tab => tab.textContent),
    press: (label: string) => act(async () => { page.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click(); await new Promise(resolve => setTimeout(resolve, 20)); }),
    edge: (label: string) => page.querySelector<HTMLElement>(`[role="separator"][aria-label="${label}"]`)!,
    async close() { await act(async () => root.unmount()); client.clear(); page.remove(); },
  };
}

test("trades move beside the chart and back, once on the page, and the device remembers it", async () => {
  const { page, tabs, press, close } = await open();
  assert.deepEqual(tabs(), ["Trades", "Top traders", "Holders"]);
  await press("Move trades beside the chart");
  assert.deepEqual(tabs(), ["Top traders", "Holders"], "the table keeps the other tabs");
  assert.equal(page.querySelector('[data-coin-chart] [aria-label="Trades"] [data-activity-panel]')?.textContent, "A trade");
  assert.equal(page.textContent!.split("A trade").length - 1, 1 + page.textContent!.split("A trader").length - 1);
  assert.equal(localStorage.getItem("blast.tradesBeside"), "true");
  assert.equal(dom.document.activeElement?.getAttribute("aria-label"), "Move trades under the chart", "the focus moves with them");
  await press("Move trades under the chart");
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
  await press("Move trades beside the chart");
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
