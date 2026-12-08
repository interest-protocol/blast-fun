import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, recordAnimations, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TileRing } = await import("../../kit/Tile.tsx");
const { PhoneCoinRow } = await import("./phone/PhoneCoinRow.tsx");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { DesktopCoinRow } = await import("./desktop/DesktopCoinRow.tsx");
const { DesktopTrending } = await import("./desktop/DesktopTrending.tsx");
const { popView } = await import("./desktop/coin.ts");
const { BOARD_TRENDING } = await import("./desktop/example-trending-data.ts");
const { NEW_GRID } = await import("./desktop/example-coins.ts");

/**
 * No money cell is ever left blank, and Home never draws a dash (Jose, 2026-12-08). A blank reads
 * as zero, and on a launchpad "nobody has traded this" and "it did not move" are different facts
 * that must not look the same — nor may either be confused with a coin too young to have a 24-hour
 * figure at all, which is not an absence but a wait. A figure still loading or unknown keeps its
 * place with a same-size placeholder; a reason with a word shows the word ("New"); nobody trading
 * is the First buy cue. The reason is spoken, and opens on a press where the cell is outside the
 * link, because a `title` never reaches a touch screen.
 */
async function row(coin: Parameters<typeof DesktopCoinRow>[0]["coin"]) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<DesktopCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const end = container.querySelector(".lr-end")!;
  const result = {
    placeholders: end.querySelectorAll("[data-figure-placeholder]").length,
    text: (end.textContent ?? "").replace(/\s+/g, " ").trim(),
    notes: [...end.querySelectorAll("[title]")].map((node) => node.getAttribute("title")),
    cells: end.childElementCount,
  };
  await act(async () => root.unmount());
  container.remove();
  return result;
}

const priced = NEW_GRID[0]!;
const bare = { ...priced, marketCap: null, change: null, priceUsd: null };

test("Home buy and sell cues preserve cents and use native amounts when USD is unknown", () => {
  assert.equal(popView({ id: 1, side: "buy", usd: "3.08" }).text, "+$3.08");
  assert.equal(popView({ id: 2, side: "sell", usd: "0.01" }).text, "−$0.01");
  assert.equal(popView({ id: 3, side: "sell", usd: null, quote: "2 SUI" }).text, "−2 SUI");
  assert.equal(popView({ id: 4, side: "buy", usd: null, quote: null }).text, "Buy");
});

test("Trending keeps the focused coin in place while its trade prints, then slides the keyed rows", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const animations = recordAnimations();
  t.mock.getter(window.HTMLElement.prototype, "offsetTop", function (this: HTMLElement) {
    return this.parentElement ? [...this.parentElement.children].indexOf(this) * 56 : 0;
  });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.reducedMotion = false;
  });
  const first = BOARD_TRENDING[0]!;
  const second = BOARD_TRENDING[1]!;
  const render = (rows: readonly (typeof BOARD_TRENDING)[number][]) => act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe="1h" other="24h" rows={rows}
      liquidity={false} sort={null} onSort={() => {}} onQuickBuy={() => {}} />,
  ));
  await render([first, second]);
  const group = container.querySelector('[role="rowgroup"]')!;
  const order = () => [...group.children].map((row) => row.getAttribute("data-list-row"));
  const link = group.querySelector("a")!;
  await act(() => link.focus());
  await render([{ ...second, rank: 1 }, { ...first, rank: 2, pop: { id: 10, side: "buy", usd: "3.08" } }]);
  assert.deepEqual(order(), [first.coin.key, second.coin.key]);
  assert.equal(document.activeElement, link);
  assert.equal(link.closest("[data-tr]")?.querySelector(".hm-pop")?.textContent, "+$3.08");
  assert.equal(animations.all.length, 0);
  await act(() => link.blur());
  assert.deepEqual(order(), [second.coin.key, first.coin.key]);
  assert.equal(group.lastElementChild?.querySelector("a"), link);
  assert.equal(animations.all.length, 2);
  assert.deepEqual(animations.all.map((animation) => animation.keyframes[0]), [{ translate: "0px 56px" }, { translate: "0px -56px" }]);
  window.reducedMotion = true;
  await render([first, second]);
  assert.deepEqual(order(), [first.coin.key, second.coin.key]);
  assert.equal(animations.all.length, 2, "reduced motion still adopts the new ranks");
});

test("a removed rank keeps its slot while another coin's Quick Buy is under the pointer", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    container.remove();
  });
  const [removed, rest, target, next] = BOARD_TRENDING;
  assert.ok(removed && rest && target && next);
  const clicked: string[] = [];
  const render = (rows: readonly (typeof BOARD_TRENDING)[number][]) => act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe="1h" other="24h" rows={rows}
      liquidity={false} sort={null} onSort={() => {}} onQuickBuy={(coin) => clicked.push(coin.key)} />,
  ));
  await render([removed, rest, target, next]);
  const group = container.querySelector('[role="rowgroup"]')!;
  const [slot, , targetSlot] = group.children;
  const button = targetSlot!.querySelector("button")!;
  await act(() => button.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  await render([rest, target, next]);
  assert.equal(group.children[2], targetSlot);
  assert.equal(group.children[0], slot);
  assert.ok(slot!.hasAttribute("inert"));
  await act(() => slot!.querySelector("button")!.click());
  await act(() => button.click());
  assert.deepEqual(clicked, [target.coin.key]);
  await act(() => button.dispatchEvent(testEvent("pointerout", { pointerType: "mouse", relatedTarget: container })));
  assert.equal(group.children[1], targetSlot);
  assert.equal(slot!.isConnected, false);
});

test("a coin with no figures still fills every money cell, and says why each is missing", async () => {
  const full = await row(priced);
  const empty = await row({ ...bare, young: false });
  assert.equal(empty.cells, full.cells, "the column keeps its shape, so rows stay aligned");
  assert.ok(!empty.text.includes("—"), `no dash on Home, got "${empty.text}"`);
  assert.ok(empty.placeholders > 0, "an unknown figure keeps its place with the placeholder, never a blank");
  assert.deepEqual(empty.notes, ["No market cap read for Paper Moon yet", "No trades in the last 24 hours"]);
});

test("a coin too young for a 24-hour figure says New, not that nobody traded it", async () => {
  const young = await row({ ...bare, young: true });
  const old = await row({ ...bare, young: false });
  assert.ok(young.text.includes("New"), `a young coin reads New, got "${young.text}"`);
  assert.ok(!old.text.includes("New"), `an older one does not, got "${old.text}"`);
  assert.notDeepEqual(young.notes, old.notes, "and the two absences give different reasons");
});

test("desktop card reasons are reachable separately from the coin link", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(
    <ul><DesktopCoinCard coin={{ ...bare, young: false }} quickBuy={null} onQuickBuy={() => {}} /></ul>,
  ));
  const link = container.querySelector("a.gc-a");
  const marketCap = container.querySelector<HTMLButtonElement>('.gc-mc button[aria-label="No market cap read for Paper Moon yet"]');
  const change = container.querySelector<HTMLButtonElement>('.gc-mc button[aria-label="No trades in the last 24 hours"]');
  assert.ok(link && marketCap && change);
  assert.equal(link.contains(marketCap), false);
  assert.equal(link.contains(change), false);

  await act(async () => marketCap.focus());
  assert.equal(document.activeElement, marketCap);
  await act(async () => marketCap.click());
  const popup = await waitFor(
    () => document.querySelector('[role="dialog"][aria-label="No market cap read for Paper Moon yet"]'),
    "the market cap explanation",
    1_000,
  );
  assert.equal(popup.textContent, "No market cap read for Paper Moon yet");
});

test("desktop Trending omits empty optional columns and keeps confirmed zeros aligned", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  type TrendingRows = Parameters<typeof DesktopTrending>[0]["rows"];
  const sparse: TrendingRows[number] = {
    coin: priced, rank: 1, sub: priced.symbol, blast: false, price: null,
    c1: null, c2: null, chartSay: "", volume: null, holders: null, liquidity: null,
    trades: null, quickBuy: null,
  };
  const confirmedZero = { ...sparse, coin: { ...NEW_GRID[1]!, holders: 0 }, rank: 2, holders: "0", liquidity: "$0" };
  const render = (rows: TrendingRows, liquidity = true) => act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity={liquidity}
      rows={rows} sort={null} onSort={() => {}} onQuickBuy={() => {}} />,
  ));

  await render([sparse]);
  assert.equal(container.querySelector(".tr-hold, .tr-liq"), null);

  await render([sparse, confirmedZero]);
  assert.ok(container.querySelector('[role="columnheader"].tr-hold'));
  assert.ok(container.querySelector('[role="columnheader"].tr-liq'));
  const holders = () => [...container.querySelectorAll('[role="cell"].tr-hold')].map((cell) => (
    cell.getAttribute("aria-label") ?? cell.querySelector(".vh")?.textContent
  ));
  const liquidity = () => [...container.querySelectorAll('[role="cell"].tr-liq')].map((cell) => cell.textContent);
  assert.deepEqual(holders(), ["Holder count unavailable", "0 holders"]);
  assert.deepEqual(liquidity(), ["", "$0"]);
  const columns = container.querySelectorAll('[role="columnheader"]').length;
  for (const row of container.querySelectorAll("[data-tr]")) {
    assert.equal(row.querySelectorAll('[role="cell"]').length, columns);
  }

  await render([sparse, confirmedZero], false);
  assert.deepEqual(holders(), ["Holder count unavailable", "0 holders"]);
  assert.equal(container.querySelector(".tr-liq"), null);
});

test("a missing phone figure opens from a separate button without navigating", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<PhoneCoinRow coin={{ ...bare, age: null, links: {} }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const link = container.querySelector("a[href]");
  const reason = "No market cap read for Paper Moon yet";
  const button = [...container.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === reason);
  assert.ok(link && button);
  assert.equal(button.closest("a"), null);
  assert.equal(button.textContent, "", "no dash");
  assert.ok(button.querySelector("[data-figure-placeholder]"), "the placeholder holds the figure's place");
  button.focus();
  assert.equal(document.activeElement, button);
  await act(async () => { button.dispatchEvent(testEvent("click", { bubbles: true })); });
  const popup = [...document.querySelectorAll('[role="dialog"]')].find((item) => item.getAttribute("aria-label") === reason);
  assert.equal(popup?.textContent, reason);
  assert.equal(link.getAttribute("href"), bare.href);
});

test("a near-complete bonding ring does not announce completion after rounding its stroke", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<TileRing form="rich" progress={99.96} symbol="KOI" />));
  assert.equal(container.querySelector("svg[role=img]")?.getAttribute("aria-label"), "Bonding 99%");
  await act(async () => root.render(<TileRing form="rich" progress={100} symbol="KOI" />));
  assert.equal(container.querySelector("svg[role=img]")?.getAttribute("aria-label"), "Bonding 100%");
});

test("the compact phone row announces the actual period of its price change", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const coin = { ...priced, change: { dir: "up", text: "+3.8%" } as const, changePeriod: "1 hour", links: {} };
  await act(async () => root.render(<PhoneCoinRow coin={coin} lane="graduated" quickBuy={null} onQuickBuy={() => {}} />));
  const link = container.querySelector("a[href]");
  const labels = link?.getAttribute("aria-labelledby")?.split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
  assert.match(labels ?? "", /1 hour \+3\.8%/);
  assert.doesNotMatch(labels ?? "", /24 hours/);
});
