import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, recordAnimations, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TileRing } = await import("../../kit/Tile.tsx");
const { PhoneCoinRow } = await import("./phone/PhoneCoinRow.tsx");
const { PhoneCoinCard } = await import("./phone/PhoneCoinCard.tsx");
const { BOARD_NEW, BOARD_GRADUATED } = await import("./phone/example-phone-coins.ts");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { DesktopCoinRow } = await import("./desktop/DesktopCoinRow.tsx");
const { DesktopTrending } = await import("./desktop/DesktopTrending.tsx");
const { popView } = await import("./desktop/coin.ts");
const { BOARD_TRENDING } = await import("./desktop/example-trending-data.ts");
const { NEW_GRID, EDGE_COINS, QUICK_BUY_2_SUI } = await import("./desktop/example-coins.ts");

/**
 * Home never draws a dash (Jose, 2026-12-08). A missing figure keeps its cell, so rows stay
 * aligned, and tells its case apart: still loading is a same-size placeholder, known to be missing
 * is nothing, and a reason with a word shows the word ("New"); nobody trading is the First buy
 * cue. The reason is always spoken, and a shown word opens it on a press where the cell is outside
 * the link, because a `title` never reaches a touch screen.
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
    notes: [...end.querySelectorAll(".vh")].map((node) => node.textContent).filter((note) => note?.startsWith("No ") || note?.startsWith("Launched")),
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

test("a coin with no figures keeps every money cell, draws nothing for a known gap, and says why", async () => {
  const full = await row(priced);
  const empty = await row({ ...bare, young: false });
  assert.equal(empty.cells, full.cells, "the column keeps its shape, so rows stay aligned");
  assert.equal(empty.placeholders, 0, "known to be missing is not loading: no placeholder bar that never fills");
  assert.deepEqual(empty.notes, ["No market cap read for Paper Moon yet", "No trades in the last 24 hours"]);
});

test("Home's blocks never draw a dash, whatever data they get", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  type TrendingRows = Parameters<typeof DesktopTrending>[0]["rows"];
  const blankRow = (coin: (typeof NEW_GRID)[number], rank: number, pending: boolean): TrendingRows[number] => ({
    coin, rank, sub: coin.symbol, blast: false, price: null, c1: null, c2: null, chartSay: "", volume: null,
    holders: null, liquidity: null, trades: null, quickBuy: null, detailsPending: pending,
  });
  const gaps = [{ ...bare, young: false }, { ...bare, young: true }, { ...bare, change: null, holders: null, activity: undefined, stats: undefined, creator: undefined }];
  const desktop = [...NEW_GRID, ...EDGE_COINS, ...gaps];
  const phone = [...BOARD_NEW, ...BOARD_GRADUATED, ...gaps.map((coin) => ({ ...coin, links: {} }))];
  await act(async () => root.render(<>
    <ul>{desktop.map((coin, index) => <DesktopCoinCard coin={{ ...coin, key: `card-${index}`, statsPending: index % 2 === 0 }} key={`c${index}`} quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => {}} />)}</ul>
    {desktop.map((coin, index) => <DesktopCoinRow coin={coin} key={`r${index}`} lane="new" quickBuy={null} onQuickBuy={() => {}} />)}
    {phone.map((coin, index) => <PhoneCoinCard coin={coin} key={`p${index}`} quickBuy={{ amount: "5", coin: "SUI", enough: false }} onQuickBuy={() => {}} />)}
    {phone.map((coin, index) => <PhoneCoinRow coin={coin} key={`q${index}`} lane="new" quickBuy={null} onQuickBuy={() => {}} />)}
    <DesktopTrending label="Trending coins" liquidity other="24h" timeframe="1h" sort={null} onSort={() => {}} onQuickBuy={() => {}}
      rows={[...BOARD_TRENDING, ...desktop.map((coin, index) => blankRow({ ...coin, key: `t-${index}` }, 100 + index, index % 2 === 0))]} />
  </>));
  const text = container.textContent ?? "";
  assert.ok(text.length > 0);
  assert.equal(text.includes("—"), false, `a dash on Home: "${text.slice(Math.max(0, text.indexOf("—") - 60), text.indexOf("—") + 20)}"`);
  assert.equal(text.includes("–"), false, "no en dash standing in for a missing move either");
  const cardMoves = [...container.querySelectorAll(".gc-mc")].map((cell) => cell.textContent ?? "");
  assert.equal(cardMoves.some((move) => /(^|[^\d.,])0(\.0)?%/.test(move)), false, "a card never shows a 0% move");
});

test("a coin too young for a 24-hour figure says New, not that nobody traded it", async () => {
  const young = await row({ ...bare, young: true });
  const old = await row({ ...bare, young: false });
  assert.ok(young.text.includes("New"), `a young coin reads New, got "${young.text}"`);
  assert.ok(!old.text.includes("New"), `an older one does not, got "${old.text}"`);
  assert.notDeepEqual(young.notes, old.notes, "and the two absences give different reasons");
});

test("lane rows give a never-traded coin the First buy press, the row's own ⚡", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const fresh = { ...priced, activity: { volume: { window: "24h", text: null, label: "No trades yet" }, firstBuy: true } };
  const pressed: string[] = [];
  await act(async () => root.render(<>
    <DesktopCoinRow coin={fresh} lane="new" quickBuy={QUICK_BUY_2_SUI} onQuickBuy={(coin) => pressed.push(`desktop ${coin.key}`)} />
    <PhoneCoinRow coin={{ ...fresh, links: {} }} lane="new" quickBuy={{ amount: "5", coin: "SUI", enough: true }} onQuickBuy={(coin) => pressed.push(`phone ${coin.key}`)} />
  </>));
  const cues = [...container.querySelectorAll("button")].filter((button) => button.getAttribute("aria-label")?.startsWith("First buy"));
  assert.equal(cues.length, 2, "one First buy press per row");
  for (const cue of cues) {
    assert.equal(cue.closest("a"), null, "outside the row link");
    await act(async () => cue.click());
  }
  assert.deepEqual(pressed, [`desktop ${fresh.key}`, `phone ${fresh.key}`]);
});

test("the List shows one buy control per coin: the Blast mark yields to the Quick Buy chip", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const [withChip, plain] = BOARD_TRENDING;
  assert.ok(withChip && plain);
  await act(async () => root.render(
    <DesktopTrending label="Trending coins" liquidity={false} other="24h" timeframe="1h" sort={null} onSort={() => {}} onQuickBuy={() => {}}
      rows={[{ ...withChip, blast: true, quickBuy: QUICK_BUY_2_SUI }, { ...plain, blast: true, quickBuy: null }]} />,
  ));
  const rows = [...container.querySelectorAll("[data-tr]")];
  assert.equal(rows[0]?.querySelector(".tr-bolt"), null);
  assert.ok(rows[1]?.querySelector(".tr-bolt"), "without a chip the Blast mark stays");
});

test("a desktop card's word for a missing move opens its reason outside the coin link", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(
    <ul><DesktopCoinCard coin={{ ...bare, young: true }} quickBuy={null} onQuickBuy={() => {}} /></ul>,
  ));
  const reason = "Launched less than 24 hours ago, so it has no full-window move yet";
  const link = container.querySelector("a.gc-a");
  const change = container.querySelector<HTMLButtonElement>(`.gc-mc button[aria-label="${reason}"]`);
  assert.ok(link && change);
  assert.equal(link.contains(change), false);
  assert.equal(change.textContent, "New");

  await act(async () => change.focus());
  assert.equal(document.activeElement, change);
  await act(async () => change.click());
  const popup = await waitFor(() => document.querySelector(`[role="dialog"][aria-label="${reason}"]`), "the move explanation", 1_000);
  assert.equal(popup.textContent, reason);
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

test("a missing phone figure's word opens from a separate button without navigating", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<PhoneCoinRow coin={{ ...bare, young: true, links: {} }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const link = container.querySelector("a[href]");
  const reason = "Launched less than 24 hours ago, so it has no full-window move yet";
  const button = [...container.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === reason);
  assert.ok(link && button);
  assert.equal(button.closest("a"), null);
  assert.equal(button.textContent, "New");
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
