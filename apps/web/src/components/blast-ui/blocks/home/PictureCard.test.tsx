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
  // The desktop card labels every stat row ("Vol 24h"), so only its figures must not read zero.
  for (const [node, zero] of [
    [<ul key="d"><DesktopCoinCard coin={quiet} onQuickBuy={() => {}} quickBuy={null} /></ul>, /\$0\b|0%/],
    [<PhoneCoinCard coin={quiet} key="p" onQuickBuy={() => {}} quickBuy={null} />, /Vol|\$0\b|0%/],
  ] as const) {
    const card = await draw(node);
    assert.doesNotMatch(card.text, zero, `no volume, zero or 0% line, got "${card.text}"`);
    assert.equal(card.container.querySelector("[data-holder-count]"), null, "zero holders are left out");
    assert.match(card.text, /\$5\.2K/, "the market cap headline stays");
    await card.done();
  }
});

test("the headline shows the change with its window, and the bar turns gold from 90%", async () => {
  const card = await draw(<ul><DesktopCoinCard coin={byKey("WHEEL")} onQuickBuy={() => {}} quickBuy={null} variant="graduating" /></ul>);
  assert.match(card.text, /\$68\.8K\s?\+38\.2%\s?24h/);
  assert.ok(card.container.querySelector("[data-gold] progress"), "94% draws the gold bar");
  assert.match(card.container.querySelector(".gc-a")?.getAttribute("aria-label") ?? "", /\+38\.2% in 24 hours.*bonding 94%/);
  await card.done();
  const falling = await draw(<ul><DesktopCoinCard coin={byKey("SLIDE")} onQuickBuy={() => {}} quickBuy={null} variant="graduating" /></ul>);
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
    { control: { ...ready, held: false, disabled: true, disabledReason: "Connect a wallet to sell" }, shown: false },
    // A holder whose Sell cannot run right now keeps it, disabled with its reason.
    { control: { ...ready, held: true, disabled: true, disabledReason: "Quick Sell unavailable" }, shown: true },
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

test("the card's Sell stays on touch screens, where a row's inline Sell hides", async () => {
  // The hide rule for touch lives in PortfolioSell's stylesheet; jsdom applies no CSS, so read it.
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("./portfolio/PortfolioSell.module.css", import.meta.url), "utf8");
  assert.match(css, /\.sellTrigger\[data-compact\]:not\(\[data-card\]\)\s*\{\s*display:\s*none/);
  for (const node of [
    <ul key="d"><DesktopCoinCard coin={byKey("HOLD")} onQuickBuy={() => {}} quickBuy={null} quickSell={ready} /></ul>,
    <PhoneCoinCard coin={byKey("HOLD")} key="p" onQuickBuy={() => {}} quickBuy={null} quickSell={ready} />,
  ]) {
    const card = await draw(node);
    assert.ok(card.container.querySelector('[aria-label="Sell Bag Holder"][data-card]'), "the card marks its Sell");
    await card.done();
  }
});

test("a recent holder change is spoken on both cards", async () => {
  const coin = { ...byKey("HOLD"), holderChange: { count: 3, expiresAtMs: Date.now() + 60_000 } };
  for (const node of [
    <ul key="d"><DesktopCoinCard coin={coin} onQuickBuy={() => {}} quickBuy={null} /></ul>,
    <PhoneCoinCard coin={coin} key="p" onQuickBuy={() => {}} quickBuy={null} />,
  ]) {
    const card = await draw(node);
    const said = [...card.container.querySelectorAll("[data-holder-change] .vh")];
    assert.equal(said.length, 1, "the chip carries its sentence");
    assert.equal(said[0]!.closest('[aria-hidden="true"]'), null, "and no hidden ancestor silences it");
    await card.done();
  }
});

test("a confirmed 0.0% shows with its window, and a missing change says why", async () => {
  const slide = byKey("SLIDE");
  const flat = await draw(<PhoneCoinCard coin={{ ...slide, change: { text: "0.0%", dir: "flat" } }} onQuickBuy={() => {}} quickBuy={null} />);
  assert.match(flat.text, /0\.0%\s?\d+[mhd]/, `flat change shows, got "${flat.text}"`);
  assert.equal(flat.container.querySelector(".k-spark")?.getAttribute("data-trend"), "down", "a flat change leaves the colour to the line");
  await flat.done();
  const missing = await draw(<ul><DesktopCoinCard coin={{ ...slide, change: null, young: false, changeMissing: "no-baseline" }} onQuickBuy={() => {}} quickBuy={null} /></ul>);
  // The desktop card's grey pill is a dash (board 2026-12-09) that opens its reason on a press.
  const pill = missing.container.querySelector(".gc-mc button[data-figure-explanation]");
  assert.equal(pill?.textContent, "\u2014");
  assert.match(pill?.getAttribute("aria-label") ?? "", /Price comparison/, "the missing change says why");
  await missing.done();
  const young = await draw(<PhoneCoinCard coin={{ ...slide, change: null, young: true }} onQuickBuy={() => {}} quickBuy={null} />);
  assert.match(young.text, /New/, "a young coin's change reads New");
  assert.equal(young.container.querySelector("a button"), null, "the phone dash is not a button inside the link");
  assert.ok(young.container.querySelector('.lg-cw > div button[data-figure-explanation]'), "a tap on the phone dash opens its reason");
  await young.done();
  // No market cap read yet, with a change: the dash explains itself outside the link; once the
  // reading arrives the lines go back inside it.
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const unpriced = { ...slide, marketCap: null };
  await act(async () => root.render(<PhoneCoinCard coin={unpriced} onQuickBuy={() => {}} quickBuy={null} />));
  assert.equal(container.textContent?.includes("\u2014"), false, "no dash for the missing market cap");
  assert.match(container.textContent ?? "", /market cap/i, "the missing market cap still says why");
  await act(async () => root.render(<PhoneCoinCard coin={slide} onQuickBuy={() => {}} quickBuy={null} />));
  assert.equal(container.querySelector("[data-figure-explanation]"), null);
  assert.ok(container.querySelector("a.lg-card b"), "with both readings the headline is inside the link");
  await act(async () => root.unmount());
  container.remove();
});
