import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { PhoneCoinCard } = await import("./phone/PhoneCoinCard.tsx");
const { PICTURE_CARD_STATES } = await import("./desktop/example-coins.ts");

async function draw(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(node));
  const text = (container.textContent ?? "").replace(/\s+/g, " ");
  return { container, text, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const byKey = (key: string) => PICTURE_CARD_STATES.find((coin) => coin.key === key)!;
const ready = { onSell: () => {} };

test("a card with nothing to say draws no zero line, on both grids", async () => {
  // Long Nap: no trades in the window, zero holders, "$0" volume.
  const quiet = byKey("NAP");
  for (const node of [
    <ul key="d"><DesktopCoinCard coin={quiet} onQuickBuy={() => {}} quickBuy={null} /></ul>,
    <PhoneCoinCard coin={quiet} key="p" onQuickBuy={() => {}} quickBuy={null} />,
  ]) {
    const card = await draw(node);
    assert.doesNotMatch(card.text, /Vol|\$0\b|0%/, `no volume, zero or 0% line, got "${card.text}"`);
    assert.equal(card.container.querySelector("[data-holder-count]"), null, "zero holders are left out");
    assert.match(card.text, /\$5\.2K/, "the market cap headline stays");
    await card.done();
  }
});

test("the headline shows the change with its window, and the bar turns gold from 90%", async () => {
  const card = await draw(<ul><DesktopCoinCard coin={byKey("WHEEL")} onQuickBuy={() => {}} quickBuy={null} /></ul>);
  assert.match(card.text, /\$68\.8K\s?\+38\.2%\s?24h/);
  assert.ok(card.container.querySelector("[data-gold] progress"), "94% draws the gold bar");
  assert.match(card.container.querySelector(".gc-a")?.getAttribute("aria-label") ?? "", /\+38\.2% in 24 hours.*bonding 94%/);
  await card.done();
  const falling = await draw(<ul><DesktopCoinCard coin={byKey("SLIDE")} onQuickBuy={() => {}} quickBuy={null} /></ul>);
  assert.equal(falling.container.querySelector("[data-gold]"), null, "21% stays on the pink ramp");
  assert.equal(falling.container.querySelector(".k-delta")?.getAttribute("data-dir"), "down");
  await falling.done();
});

test("the price line takes its colour from the change beside it", async () => {
  // Slide's line falls; read with a +0.1% change, the card must not pair green figures with a red line.
  const slide = byKey("SLIDE");
  for (const [change, trend] of [[{ text: "+0.1%", dir: "up" }, "up"], [slide.change, "down"], [null, "down"]] as const) {
    const card = await draw(<PhoneCoinCard coin={{ ...slide, change }} onQuickBuy={() => {}} quickBuy={null} />);
    assert.equal(card.container.querySelector(".k-spark")?.getAttribute("data-trend"), trend, JSON.stringify(change));
    await card.done();
  }
});

test("Sell shows to holders only", async () => {
  const coin = byKey("HOLD");
  const cases = [
    { control: ready, shown: true },
    { control: { ...ready, busy: true, disabled: true }, shown: true },
    { control: { ...ready, disabled: true, disabledReason: "No balance in your active wallet" }, shown: false },
    { control: undefined, shown: false },
  ];
  for (const { control, shown } of cases) {
    for (const node of [
      <ul key="d"><DesktopCoinCard coin={coin} onQuickBuy={() => {}} quickBuy={null} quickSell={control} /></ul>,
      <PhoneCoinCard coin={coin} key="p" onQuickBuy={() => {}} quickBuy={null} quickSell={control} />,
    ]) {
      const card = await draw(node);
      assert.equal(Boolean(card.container.querySelector('[aria-label="Sell Bag Holder"]')), shown, JSON.stringify(control));
      await card.done();
    }
  }
});
