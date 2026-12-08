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
 * A Home list row shows only what it knows (Jose, 2026-12-08): a figure nobody knows yet is left
 * out rather than drawn as a dash or a word in a number column, and the row's link still names
 * every figure it has. Cards and the desktop Trending table keep their own reasons below.
 */
async function row(coin: Parameters<typeof DesktopCoinRow>[0]["coin"]) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<DesktopCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const end = container.querySelector(".lr-end")!;
  const result = {
    text: (end.textContent ?? "").replace(/\s+/g, " ").trim(),
    notes: [...end.querySelectorAll("[title]")].map((node) => node.getAttribute("title")),
    cells: end.childElementCount,
    label: container.querySelector("[aria-label]")?.getAttribute("aria-label") ?? "",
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

test("a list row shows nothing for a figure nobody knows: no dash, no New, no price", async () => {
  // Jose's Home audit, 2026-12-08: a dash or "New" in a number column reads as a broken board, and a
  // bare price is a run of zeros. The row's link still names every figure it has.
  const empty = await row({ ...bare, young: false });
  assert.equal(empty.text, "", `no placeholder in the money column, got "${empty.text}"`);
  assert.match(empty.label, /No market cap read/, "the row's label says why the market cap is missing");
  assert.match(empty.label, /unavailable|No trades/, "and why the change is missing");
  const young = await row({ ...bare, young: true });
  assert.ok(!young.text.includes("New"), `a young coin's missing move is not a word in a number column, got "${young.text}"`);
  const full = await row(priced);
  assert.ok(full.text.includes(priced.marketCap!), "a known market cap still leads the right column");
});

test("a list row keeps the figures that carry signal in its gray line and drops zeros", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const activity = {
    volume: { window: "24h", text: "$87", label: "24h volume: $87" },
    recentVolume: { text: "$12", label: "$12 volume in five minutes" },
    dexSwaps: { text: "4", label: "4 swaps" },
    liquidity: { text: "$9K", label: "Pool liquidity: $9K" },
  } as const;
  await act(async () => root.render(<DesktopCoinRow coin={{ ...priced, holders: 31, age: "3h", activity }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const meta = container.querySelector(".k-row-main .k-row-sub")!;
  const text = (meta.textContent ?? "").replace(/\s+/g, " ");
  for (const shown of ["3h", "31", "Vol $87", "Liq $9K"]) assert.ok(text.includes(shown), `${shown} stays on the row, got "${text}"`);
  // Jose, 2026-12-08: the lane header names the window, a 5m volume read as a price, and a swap count is noise.
  const drawn = meta.cloneNode(true) as Element;
  for (const spoken of drawn.querySelectorAll(".vh")) spoken.remove();
  for (const gone of ["24h", "5m", "DEX"]) assert.ok(!drawn.textContent!.includes(gone), `${gone} is not drawn on the row, got "${drawn.textContent}"`);
  assert.ok(!container.querySelector(".lr2-px"), "no price on the row");
  await act(async () => root.render(<DesktopCoinRow coin={{ ...priced, holders: 0, activity: { volume: { window: "24h", text: null, label: "24h volume unavailable" } } }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const quiet = (container.querySelector(".k-row-main")?.textContent ?? "").replace(/\s+/g, " ");
  assert.ok(!/\b0 holders?\b|Vol —|—/.test(quiet), `zero holders and an unknown volume are left out, got "${quiet}"`);
  const zeros = {
    volume: { window: "24h", text: "$0", label: "24h volume: $0" },
    dexSwaps: { text: "0", label: "0 swaps" },
    tradeSides: { buys: "3", sells: "0", label: "3 buys and 0 sells" },
    liquidity: { text: "$0", label: "Pool liquidity: $0" },
  } as const;
  await act(async () => root.render(<DesktopCoinRow coin={{ ...priced, activity: zeros }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  // What the eye reads: the spoken labels (`.vh`) keep the whole fact, "3 buys and 0 sells".
  const seen = container.querySelector(".k-row-main .k-row-sub")!.cloneNode(true) as Element;
  for (const spoken of seen.querySelectorAll(".vh")) spoken.remove();
  const zeroLine = (seen.textContent ?? "").replace(/\s+/g, " ");
  assert.ok(zeroLine.includes("3 buys"), `a real count stays, got "${zeroLine}"`);
  assert.ok(!/\$0|\b0 (DEX|sells)/.test(zeroLine), `zero counts are left out, got "${zeroLine}"`);
});

test("a desktop card explains a missing market cap apart from its link, and keeps explained dashes for a coin with nothing yet", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  // Market cap is a required figure: with no read and no change, the card still keeps its explained dash.
  await act(async () => root.render(
    <ul><DesktopCoinCard coin={{ ...bare, young: false }} quickBuy={null} onQuickBuy={() => {}} /></ul>,
  ));
  assert.ok(container.querySelector('.gc-mc button[aria-label="No market cap read for Paper Moon yet"]'));
  await act(async () => root.render(
    <ul><DesktopCoinCard coin={{ ...bare, change: priced.change, young: false }} quickBuy={null} onQuickBuy={() => {}} /></ul>,
  ));
  const link = container.querySelector("a.gc-a");
  const marketCap = container.querySelector<HTMLButtonElement>('.gc-mc button[aria-label="No market cap read for Paper Moon yet"]');
  assert.ok(link && marketCap);
  assert.equal(link.contains(marketCap), false);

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

  // The other window's move is also spoken in the first change cell (CSS shows it only once its own column hides);
  // a missing or explained move is not repeated there.
  const day = { text: "+5%", dir: "up" as const, say: "up 5% over 24 hours" };
  await render([{ ...sparse, c2: day }]);
  const echoes = [...container.querySelectorAll("[data-tr] .vh")].filter((el) => el.textContent === ", up 5% over 24 hours" && !el.closest(".tr-c2"));
  assert.equal(echoes.length, 1);
  await render([{ ...sparse, c2: { ...day, note: "Launched less than 24 hours ago" } }]);
  assert.doesNotMatch(container.querySelector('[data-tr]')?.textContent ?? "", /up 5% over 24 hours/);

  await render([sparse, confirmedZero]);
  assert.ok(container.querySelector('[role="columnheader"].tr-hold'));
  assert.ok(container.querySelector('[role="columnheader"].tr-liq'));
  const holders = () => [...container.querySelectorAll('[role="cell"].tr-hold')].map((cell) => (
    cell.getAttribute("aria-label") ?? cell.querySelector(".vh")?.textContent ?? cell.textContent
  ));
  const liquidity = () => [...container.querySelectorAll('[role="cell"].tr-liq')].map((cell) => cell.textContent);
  assert.deepEqual(holders(), ["", "0 holders"]);
  assert.deepEqual(liquidity(), ["", "$0"]);
  // Optional figures leave their cells empty; required ones (price, change, market cap) keep the explained dash.
  const sparseRow = container.querySelector("[data-tr]")!;
  for (const optional of [".tr-vol", ".tr-hold", ".tr-tx"]) {
    assert.equal(sparseRow.querySelector(`[role="cell"]${optional}`)?.textContent, "", optional);
  }
  // Home draws no dash: a missing change leaves its cell empty and still speaks and titles the reason.
  const missingChange = sparseRow.querySelector('[role="cell"].tr-c2');
  assert.equal(missingChange?.textContent?.includes("\u2014"), false, "no dash");
  assert.equal(missingChange?.querySelector("[title]")?.getAttribute("title"), "No 24h move read yet", "a missing change explains its gap");
  const columns = container.querySelectorAll('[role="columnheader"]').length;
  for (const row of container.querySelectorAll("[data-tr]")) {
    assert.equal(row.querySelectorAll('[role="cell"]').length, columns);
  }

  await render([sparse, confirmedZero], false);
  assert.deepEqual(holders(), ["", "0 holders"]);
  assert.equal(container.querySelector(".tr-liq"), null);
});

test("a phone row with no figures shows no dash and keeps its link", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<PhoneCoinRow coin={{ ...bare, age: null, links: {} }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  assert.equal(container.querySelector("a[href]")?.getAttribute("href"), bare.href);
  assert.ok(!(container.textContent ?? "").includes("—"), "no dash anywhere on the row");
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
