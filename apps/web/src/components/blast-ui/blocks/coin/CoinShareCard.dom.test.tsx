import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { CoinRiskModel } from "./coin-risk-card.ts";
import type { CoinShareModel } from "./coin-share-card.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinShare } = await import("./CoinShareCard.tsx");

const COIN: CoinShareModel = {
  coinType: "0xa1::frog::FROG", iconUrl: null, symbol: "FROG", name: "Frog", quote: null, stage: "bonding", cap: "$11.3K", ownTrade: 1,
  start: null, end: null, progress: 40, sellBurnBps: null, note: "A frog.", url: "https://blast.fun/c/frog",
};
const RISK: CoinRiskModel = {
  coinType: COIN.coinType, iconUrl: null, symbol: "FROG", name: "Frog", quote: null, url: COIN.url,
  curveIncluded: false, state: "ok", top10: null, checks: [], facts: [],
};

/** The page's share button, whose sheet is open, and the page's figures as they change under it. */
async function openSheet(t: TestContext) {
  const container = document.body.appendChild(document.createElement("div"));
  container.dataset.blastUi = "";
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const page = (model: Partial<CoinShareModel>, risk: CoinRiskModel | null = RISK) => act(async () => root.render(<CoinShare model={{ ...COIN, ...model }} risk={risk} />));
  await page({});
  await act(async () => container.querySelector("button")!.click());
  const sheet = () => document.querySelector('[role="dialog"]')!;
  return {
    page,
    chooseRisk: () => act(async () => [...sheet().querySelectorAll("button")].find((button) => button.textContent === "Risk check")!.click()),
    card: () => sheet().querySelector('svg[role="img"]')!.getAttribute("aria-label")!,
    chooser: () => sheet().querySelector('[aria-label="Card"]'),
  };
}

test("a trade that lands as the last wait ends gets a wait of its own", async (t) => {
  const later = globalThis.setTimeout;
  const waits: (() => void)[] = [];
  t.mock.method(globalThis, "setTimeout", (run: () => void, ms?: number) => {
    if (ms !== 5_000) return later(run, ms);
    waits.push(run);
    return later(() => {}, 0);
  });
  const sheet = await openSheet(t);
  await sheet.page({ ownTrade: 2, capPending: true, cap: null });
  assert.equal(waits.length, 1);
  await act(async () => {
    waits[0]!();
    await sheet.page({ ownTrade: 3, capPending: true, cap: null });
  });
  assert.equal(waits.length, 2);
});

// This fails if a card opened just after a return states the old market cap, never stands at all, or misses the live one.
test("a card never states a cap the page only keeps from before, and takes the live one when it lands", async (t) => {
  const later = globalThis.setTimeout;
  let waited = () => {};
  t.mock.method(globalThis, "setTimeout", (run: () => void, ms?: number) => {
    if (ms !== 5_000) return later(run, ms);
    waited = run;
    return later(() => {}, 0);
  });
  const sheet = await openSheet(t);
  await sheet.page({ ownTrade: 2, capPending: true, capLate: true, cap: "$9K" });
  await act(async () => waited());
  assert.match(sheet.card(), /Market cap —/);
  assert.equal(document.querySelector('[role="dialog"] rect[width="400"]'), null, "after its wait it stands, without the figure");
  await sheet.page({ ownTrade: 2, cap: "$12K" });
  assert.match(sheet.card(), /\$12K/);
  await sheet.page({ ownTrade: 3, capPending: true, capLate: true, cap: "$9K" });
  await act(async () => waited());
  await sheet.page({ ownTrade: 3, capPending: true, cap: "$8K" });
  assert.match(sheet.card(), /Market cap —/, "nor the page's first figure, once the kept one ends");
  // Opened as the kept price is about to end: its wait ends on the page's first figure, which is old too.
  const old = { ...RISK, facts: [{ label: "Market cap", value: "$9K" }, { label: "Holders", value: "12" }] };
  await sheet.page({ ownTrade: 4, capPending: true, capLate: true, cap: "$9K" }, old);
  await sheet.page({ ownTrade: 4, capPending: true, cap: "$8K" }, old);
  await act(async () => waited());
  assert.match(sheet.card(), /Market cap —/);
  await sheet.chooseRisk();
  assert.match(sheet.card(), /Market cap —, Holders 12/, "the risk card leaves it out too");
  await sheet.page({ ownTrade: 4, cap: "$12K" }, { ...old, facts: [{ label: "Market cap", value: "$12K" }] });
  assert.match(sheet.card(), /Market cap \$12K/);
});

test("the risk card stays chosen while the page's checks are away", async (t) => {
  const sheet = await openSheet(t);
  await sheet.chooseRisk();
  const risk = sheet.card();
  await sheet.page({}, null);
  await sheet.page({ ownTrade: 2 }, null);
  assert.notEqual(sheet.card(), risk, "no checks, no risk card");
  await sheet.page({ ownTrade: 2 });
  assert.equal(sheet.card(), risk);
  assert.ok(sheet.chooser());
});
