import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom, recordAnimations, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
// jsdom has no AnimationEvent constructor; React otherwise uses a vendor event.
Object.defineProperty(window, "AnimationEvent", { value: window.Event });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TileRing } = await import("../../kit/Tile.tsx");
const { PhoneCoinRow } = await import("./phone/PhoneCoinRow.tsx");
const { PhoneCoinCard } = await import("./phone/PhoneCoinCard.tsx");
const { BOARD_NEW, BOARD_GRADUATED, BUSY_ACTIVITY, BUSY_HOLDER_CHANGE, QUIET_ACTIVITY } = await import("./phone/example-phone-coins.ts");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { DesktopCoinRow } = await import("./desktop/DesktopCoinRow.tsx");
const { DesktopTrending } = await import("./desktop/DesktopTrending.tsx");
const { popView } = await import("./desktop/coin.ts");
const { BOARD_TRENDING } = await import("./desktop/example-trending-data.ts");
const { NEW_GRID, EDGE_COINS, QUICK_BUY_2_SUI } = await import("./desktop/example-coins.ts");
const { cashCoinOf, portfolioCoinOf } = await import("../../../social/app-home/desktop/desktop-home-model.ts");
const { curveUsd } = await import("../../../social/app-home/swap/swap-curve-model.ts");

/**
 * Home never draws a dash (Jose, 2026-12-08). A missing figure keeps its cell, so rows stay
 * aligned, and tells its case apart: still loading is a same-size placeholder, known to be missing
 * is nothing, and a reason with a word shows the word ("New"); nobody trading is the First buy
 * cue. The reason is always spoken, and a shown word opens it on a press where the cell is outside
 * the link, because a `title` never reaches a touch screen. A list row shows only what it knows: a
 * figure nobody knows yet is left out, and the row's link still names every figure it has.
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
    label: container.querySelector("[aria-label]")?.getAttribute("aria-label") ?? "",
  };
  await act(async () => root.unmount());
  container.remove();
  return result;
}

const priced = NEW_GRID[0]!;
const bare = { ...priced, marketCap: null, change: null, priceUsd: null };

test("Home buy and sell cues preserve cents and use native amounts when USD is unknown", () => {
  assert.equal(popView({ id: 1, side: "buy", usd: "99.999999999999999" }).tier, "small");
  assert.equal(popView({ id: 1, side: "buy", usd: "100.00" }).tier, "big");
  assert.equal(popView({ id: 1, side: "buy", usd: "3.08" }).text, "+$3.08");
  assert.equal(popView({ id: 2, side: "sell", usd: "0.01" }).text, "−$0.01");
  assert.equal(popView({ id: 3, side: "sell", usd: null, quote: "2 SUI" }).text, "−2 SUI");
  assert.equal(popView({ id: 4, side: "buy", usd: null, quote: null }).text, "Buy");
});

test("a coin with a price and no market cap leads with its price on every row and card, with no dash", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const props = { quickBuy: null, onQuickBuy: () => {} };
  const solo = { marketCap: null, soloPrice: "$3.5", priceUsd: "3.5", activity: undefined, stats: undefined };
  await act(async () => root.render(<>
    <div><DesktopCoinRow coin={{ ...priced, ...solo }} lane="graduated" {...props} /></div>
    <div><PhoneCoinRow coin={{ ...BOARD_NEW[0]!, ...solo }} lane="new" {...props} /></div>
    <div><PhoneCoinRow coin={{ ...BOARD_GRADUATED[0]!, ...solo }} lane="graduated" {...props} /></div>
    <div><PhoneCoinCard coin={{ ...BOARD_GRADUATED[0]!, ...solo }} {...props} /></div>
    <div><DesktopCoinCard coin={{ ...priced, ...solo }} {...props} /></div>
  </>));
  for (const view of container.children) {
    assert.match(view.textContent ?? "", /\$3\.5/);
    assert.doesNotMatch(view.textContent ?? "", /—|market cap/i);
    const spoken = [...view.querySelectorAll("*")].flatMap((node) => ["aria-label", "aria-description", "title"].map((name) => node.getAttribute(name) ?? "")).join(" ");
    assert.doesNotMatch(spoken, /market cap/i);
    assert.doesNotMatch(view.querySelector("a[aria-description]")?.getAttribute("aria-description") ?? "", /\$3\.5/, "the price is spoken once");
  }
  // The table keeps its Market cap cell empty; the coin's byline holds the price for widths without a Price column.
  const row = { coin: { ...priced, ...solo }, rank: 1, sub: "SUI", blast: false, price: { text: "$3.5", say: "$3.5" }, c1: null, c2: null, chartSay: "", volume: null, holders: null, trades: null, quickBuy: null };
  await act(async () => root.render(<DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity={false} rows={[row]} sort={null} onSort={() => {}} onQuickBuy={() => {}} />));
  assert.match(container.querySelector('[class*="narrowPrice"]')?.textContent ?? "", /^Price .*\$3\.5/);
  assert.match(container.querySelector(".tr-r .tr-cap")?.textContent ?? "", /^No market cap for this coin here/);
  const lapsed = { ...row, coin: { ...row.coin, soloPrice: null, priceUsd: null }, price: null };
  await act(async () => root.render(<DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity={false} rows={[lapsed]} sort={null} onSort={() => {}} onQuickBuy={() => {}} />));
  for (const cell of [".tr-cap", ".tr-pr"]) assert.match(container.querySelector(`.tr-r ${cell}`)?.textContent ?? "", /^No price for .+ right now/);
});

test("every row shows what a move covers when that is less than the window", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const props = { quickBuy: null, onQuickBuy: () => {} };
  const change = { text: "+10.0%", dir: "up" } as const;
  const draw = async (period?: string) => {
    const move = { change: { ...change, period } };
    await act(async () => root.render(<>
      <DesktopCoinRow coin={{ ...priced, ...move }} lane="new" {...props} />
      <PhoneCoinRow coin={{ ...BOARD_NEW[0]!, ...move }} lane="new" {...props} />
      <PhoneCoinRow coin={{ ...BOARD_GRADUATED[0]!, ...move }} lane="graduated" {...props} />
    </>));
    return [...container.querySelectorAll(".lr-end > .k-delta")].map((node) => node.textContent);
  };
  assert.deepEqual(await draw("1h 55m"), Array(3).fill("+10.0%1h 55m"));
  assert.deepEqual(await draw(), Array(3).fill("+10.0%"));
});

test("desktop and both phone rows describe a fill without unsolicited announcements", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const pop = { id: 1, side: "sell", usd: "3.08" } as const;
  const props = { quickBuy: null, onQuickBuy: () => {}, pop };
  await act(async () => root.render(<>
    <DesktopCoinRow coin={priced} lane="new" {...props} />
    <PhoneCoinRow coin={BOARD_NEW[0]!} lane="new" {...props} />
    <PhoneCoinRow coin={BOARD_GRADUATED[0]!} lane="graduated" {...props} />
  </>));
  const links = [...container.querySelectorAll("a[aria-description]")];
  assert.deepEqual(links.map(link => link.getAttribute("aria-description")), [
    "Sell −$3.08",
    "Sell −$3.08",
    "Sell −$3.08",
  ]);
  assert.equal(links.some(link => link.closest("[aria-live]")), false);
});

test("Home rows only draw trade counts alongside a usable chart", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const props = { lane: "new" as const, quickBuy: null, onQuickBuy: () => {} };
  const tradeSides = { buys: "0", sells: "1", label: "0 buys and 1 sell" };
  const activity = { ...BUSY_ACTIVITY, tradeSides };
  for (const spark of [undefined, [1], [1, 2], []]) {
    await act(async () => root.render(<>
      <DesktopCoinRow coin={{ ...priced, spark, activity }} {...props} />
      <PhoneCoinRow coin={{ ...BOARD_NEW[0]!, spark, activity }} {...props} />
    </>));
    const groups = container.querySelectorAll("[data-signals]");
    assert.equal(groups.length, 2);
    for (const group of groups) {
      const charted = spark?.length === 2;
      assert.equal(!!group.querySelector(".k-spark"), charted);
      assert.equal(group.querySelector('[aria-label="0 buys and 1 sell"]')?.textContent, charted ? "1" : undefined);
    }
  }
});

test("phone rows omit an empty buys and sells pair but announce one-sided activity", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  for (const [buys, sells] of [["0", "0"], ["1", "0"], ["0", "4"]] as const) {
    const label = `${buys} buys and ${sells} sells`;
    const activity = { ...BUSY_ACTIVITY, tradeSides: { buys, sells, label } };
    const coin = { ...BOARD_NEW[0]!, activity };
    await act(async () => root.render(<PhoneCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
    const link = container.querySelector("a[href]")!;
    assert.equal((link.getAttribute("aria-description") ?? "").includes(label), buys !== "0" || sells !== "0", label);
  }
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

test("only the hovered rank holds its slot, and a departed target cannot be bought", async (t) => {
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
  assert.equal(slot!.isConnected, false);
  assert.equal(group.children[1]?.getAttribute("data-list-row"), next.coin.key);
  await act(() => button.click());
  assert.deepEqual(clicked, [target.coin.key]);
  await render([next, rest, removed]);
  assert.equal(group.children[2], targetSlot);
  assert.ok(targetSlot!.hasAttribute("inert"));
  await act(() => button.click());
  assert.deepEqual(clicked, [target.coin.key]);
  await act(() => button.dispatchEvent(testEvent("pointerout", { pointerType: "mouse", relatedTarget: container })));
  assert.equal(targetSlot!.isConnected, false);
  assert.equal(group.children.length, 3);
});

test("moving directly between rows transfers only the displayed slot and keeps its figures live", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    container.remove();
  });
  const [first, second, third] = BOARD_TRENDING;
  assert.ok(first && second && third);
  const render = (rows: readonly (typeof BOARD_TRENDING)[number][]) => act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe="1h" other="24h" rows={rows}
      liquidity={false} sort={null} onSort={() => {}} onQuickBuy={() => {}} />,
  ));
  await render([first, second, third]);
  const group = container.querySelector('[role="rowgroup"]')!;
  const keys = () => [...group.children].map(node => node.getAttribute("data-list-row"));
  const hover = (index: number) => act(() => {
    group.children[index]!.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" }));
  });
  await hover(0);
  await render([third, second, first]);
  assert.deepEqual(keys(), [first.coin.key, third.coin.key, second.coin.key]);
  await hover(1);
  await render([second, first, { ...third, rank: 7, holders: "8,765" }]);
  assert.deepEqual(keys(), [second.coin.key, third.coin.key, first.coin.key]);
  assert.match(group.children[1]!.textContent ?? "", /8,765/);
  assert.equal(group.children[1]!.querySelector(".tr-c0")!.textContent, "7");
});

test("a list row shows nothing for a figure nobody knows: no dash, no New, no price", async () => {
  // Jose's Home audit, 2026-12-08: a dash or "New" in a number column reads as a broken board, and a
  // bare price is a run of zeros. The row's link still names every figure it has.
  const empty = await row({ ...bare, young: false });
  assert.equal(empty.text, "", `no placeholder in the money column, got "${empty.text}"`);
  assert.match(empty.label, /No market cap read/, "the row's label says why the market cap is missing");
  assert.match(empty.label, /unavailable|No trades|no reading yet/, "and why the change is missing");
  const young = await row({ ...bare, young: true });
  assert.ok(!young.text.includes("New"), `a young coin's missing move is not a word in a number column, got "${young.text}"`);
  const full = await row(priced);
  assert.ok(full.text.includes(priced.marketCap!), "a known market cap still leads the right column");
});

test("Home's rows and phone cards never draw a dash, whatever data they get", async (t) => {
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
  // One stable, unique key per coin (the fixtures repeat a few), so React keys never use the list index.
  const unique = <T extends { key: string }>(coins: readonly T[]): T[] => coins.map((coin, n) => ({ ...coin, key: `${coin.key}~${n}` }));
  const desktop = unique([...NEW_GRID, ...EDGE_COINS, ...gaps]);
  const phone = unique([...BOARD_NEW, ...BOARD_GRADUATED, ...gaps.map((coin) => ({ ...coin, links: {} }))]);
  await act(async () => root.render(<>
    {desktop.map((coin) => <DesktopCoinRow coin={coin} key={coin.key} lane="new" quickBuy={null} onQuickBuy={() => {}} />)}
    {phone.map((coin) => <PhoneCoinCard coin={coin} key={coin.key} quickBuy={{ amount: "5", coin: "SUI", enough: false, signs: false }} onQuickBuy={() => {}} />)}
    {phone.map((coin) => <PhoneCoinRow coin={coin} key={coin.key} lane="new" quickBuy={null} onQuickBuy={() => {}} />)}
    <DesktopTrending label="Trending coins" liquidity other="24h" timeframe="1h" sort={null} onSort={() => {}} onQuickBuy={() => {}}
      rows={[...BOARD_TRENDING, ...desktop.map((coin, index) => blankRow({ ...coin, key: `t-${index}` }, 100 + index, index % 2 === 0))]} />
  </>));
  const text = container.textContent ?? "";
  assert.ok(text.length > 0);
  assert.equal(text.includes("—"), false, `a dash on Home: "${text.slice(Math.max(0, text.indexOf("—") - 60), text.indexOf("—") + 20)}"`);
  assert.equal(text.includes("–"), false, "no en dash standing in for a missing move either");
});

test("a list row keeps the figures that carry signal in its gray line and drops zeros", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const activity = {
    volume: { window: "24h", text: "$87", label: "24h volume: $87" },
    recentVolume: { text: "$12", label: "$12 volume in five minutes" },
    trades: { text: "4", label: "4 trades" },
    liquidity: { text: "$9K", label: "Pool liquidity: $9K" },
  } as const;
  await act(async () => root.render(<DesktopCoinRow coin={{ ...priced, holders: 31, age: "3h", activity }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const meta = container.querySelector(".k-row-main .k-row-sub")!;
  const text = (meta.textContent ?? "").replace(/\s+/g, " ");
  for (const shown of ["3h", "31", "Vol $87", "Liq $9K"]) assert.ok(text.includes(shown), `${shown} stays on the row, got "${text}"`);
  // Jose, 2026-12-08: the lane header names the window, a 5m volume read as a price, and a swap count is noise.
  const drawn = meta.cloneNode(true) as Element;
  for (const spoken of drawn.querySelectorAll(".vh")) spoken.remove();
  for (const gone of ["24h", "5m", "trades"]) assert.ok(!drawn.textContent!.includes(gone), `${gone} is not drawn on the row, got "${drawn.textContent}"`);
  assert.ok(!container.querySelector(".lr2-px"), "no price on the row");
  await act(async () => root.render(<DesktopCoinRow coin={{ ...priced, holders: 0, activity: { volume: { window: "24h", text: null, label: "24h volume unavailable" } } }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const quiet = (container.querySelector(".k-row-main")?.textContent ?? "").replace(/\s+/g, " ");
  assert.ok(!/\b0 holders?\b|Vol —|—/.test(quiet), `zero holders and an unknown volume are left out, got "${quiet}"`);
  const zeros = {
    volume: { window: "24h", text: "$0", label: "24h volume: $0" },
    trades: { text: "0", label: "0 trades" },
    tradeSides: { buys: "3", sells: "0", label: "3 buys and 0 sells" },
    liquidity: { text: "$0", label: "Pool liquidity: $0" },
  } as const;
  await act(async () => root.render(<DesktopCoinRow coin={{ ...priced, activity: zeros }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  // What the eye reads: the spoken labels (`.vh`) keep the whole fact, "3 buys and 0 sells".
  const seen = container.querySelector(".k-row-main .k-row-sub")!.cloneNode(true) as Element;
  for (const spoken of seen.querySelectorAll(".vh")) spoken.remove();
  const zeroLine = (seen.textContent ?? "").replace(/\s+/g, " ");
  assert.equal(container.querySelector('[data-signals] [aria-label="3 buys and 0 sells"]')?.textContent, "3");
  assert.ok(!/\$0|\b0 (trades|sells)/.test(zeroLine), `zero counts are left out, got "${zeroLine}"`);
});

/**
 * A phone row has about 140px for its gray line, and a coin trading hard fills it many times over.
 * Left to wrap, the reported row stood four lines tall while its neighbours stood one, and the lane
 * came apart (2026-12-10). So the line is held to one row and the row carries only what fits: how
 * old it is, how much traded and how many hold it, with the links last because they are the first
 * thing worth giving up. What the row leaves out it leaves out for a reader too, so a glance and a
 * screen reader get the same row; the desktop row, which has the width, still draws all of it.
 */
test("a busy coin never grows the phone row: one line, volume first, holders in turn", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const busy = {
    ...BOARD_NEW[0]!,
    age: "31m",
    holders: 10,
    holderChange: BUSY_HOLDER_CHANGE,
    links: { x: "#x", web: "#web", telegram: "#tg" },
    activity: BUSY_ACTIVITY,
  };
  await act(async () => root.render(<PhoneCoinRow coin={busy} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const meta = container.querySelector(".k-row-main .k-row-sub")!;
  assert.ok(meta.hasAttribute("data-one-line"), "the phone row's line is held to one row");

  const drawn = meta.cloneNode(true) as Element;
  for (const spoken of drawn.querySelectorAll(".vh")) spoken.remove();
  for (const waiting of drawn.querySelectorAll('[data-part="turn"] > span > *:not([data-on])')) waiting.remove();
  const seen = (drawn.textContent ?? "").replace(/\s+/g, " ");
  for (const gone of ["buys", "sells", "Liq", "5m"]) {
    assert.ok(!seen.includes(gone), `${gone} is left to the coin page, got "${seen}"`);
  }
  assert.ok(seen.includes("31m"), `the age stays on the row, got "${seen}"`);

  // One figure fits after the age. Holders are arriving fast here, and volume still leads, because
  // every row in the list shows the same figure at the same time (Jose, 2026-12-28).
  assert.match((drawn.querySelector('[data-part="turn"]')?.textContent ?? "").trim(), /^Vol /, `volume leads on every row, got "${seen}"`);

  // Every figure that shares the slot stays mounted and one is shown, so the slot is always as wide
  // as its widest figure. That is what keeps the links from blinking and sliding on the clock: the
  // first attempt let the figure shrink instead, and spent the row's width on link glyphs.
  const sharing = [...meta.querySelectorAll('[data-part="turn"] > span > *')];
  assert.equal(sharing.length, 2, "volume and holders share the slot");
  const inSlot = sharing.map((figure) => (figure.textContent ?? "").replace(/\s+/g, " ").trim());
  assert.ok(!inSlot.some((text) => /buys|trades|Liq/.test(text)), `and nothing else does, got ${JSON.stringify(inSlot)}`);
  assert.deepEqual(sharing.filter((figure) => figure.hasAttribute("data-on")).length, 1, "exactly one of them is shown");

  // `data-part` is also what the CSS keys on to spare the First buy press, so it is pinned here.
  const order = [...meta.querySelectorAll(":scope > [data-part]")].map((part) => part.getAttribute("data-part"));
  assert.deepEqual(order, ["age", "turn", "trail"]);

  // The eye gets one figure at a time, so the reader gets all of them once instead of hearing the
  // row's name change under them every few seconds.
  assert.ok(meta.hasAttribute("data-rotating"), "a row with more figures than slots is marked rotating");
  assert.equal(meta.querySelector('[data-part="turn"]')?.getAttribute("aria-hidden"), "true", "the turning slot is not read twice");
  const stable = (meta.querySelector(":scope > .vh")?.textContent ?? "");
  for (const heard of ["holders", "traded in the last 24 hours"]) {
    assert.ok(stable.toLowerCase().includes(heard), `the reader hears the ${heard} whatever the clock shows, got "${stable}"`);
  }

  // The row speaks what it shows, no less and no more: a reader gets the same figures a glance does,
  // with their full words. What the row leaves to the coin page it leaves there for everyone, so the
  // dropped figures must not linger as spoken-only text either.
  const heard = meta.cloneNode(true) as Element;
  for (const hidden of heard.querySelectorAll("[aria-hidden='true']")) hidden.remove();
  const said = (heard.textContent ?? "").replace(/\s+/g, " ");
  assert.ok(said.includes("10 holders"), `the holder count is spoken, got "${said}"`);
  for (const gone of ["buys and sells", "of liquidity", "27 trades"]) {
    assert.ok(!said.includes(gone), `"${gone}" is left to the coin page for a reader too, got "${said}"`);
  }
  // Holders arriving fast appear in bold; weight is no signal to a reader, so the words are spoken.
  assert.ok(said.includes("more in the last 5 minutes"), `fast growth is spoken, not colour alone, got "${said}"`);

  // The row's own label says "31m old" in words, so the bare figure here is for the eye only and a
  // reader hears the age once.
  const row = container.querySelector(".k-row")!;
  const spokenRow = [...row.querySelectorAll("[id$='-main'], [id$='-facts']")].map((part) => {
    const copy = part.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll("[aria-hidden='true']")) hidden.remove();
    return copy.textContent ?? "";
  }).join(" ").replace(/\s+/g, " ");
  assert.equal(spokenRow.match(/31m/g)?.length, 1, `the age is spoken once, got "${spokenRow}"`);

  // The desktop row has the width, so it still draws every figure.
  const wideCoin = { ...priced, age: busy.age, holders: busy.holders, holderChange: busy.holderChange, activity: busy.activity };
  await act(async () => root.render(<DesktopCoinRow coin={wideCoin} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const wide = (container.querySelector(".k-row-main .k-row-sub")?.textContent ?? "").replace(/\s+/g, " ");
  assert.ok(wide.includes("Liq $12.4K"));
  const pair = container.querySelector("[data-signals] [role=img]")!;
  assert.match(pair.getAttribute("aria-label")!, /19 buys.*8 sells/);
  assert.deepEqual([...pair.children].map((node) => node.textContent), ["19", "8"]);
  // The count is the narrow line's stand-in for the pair. Showing both would say one thing twice.
  assert.ok(!wide.includes("27 trades"), `the wide row keeps the pair and not its total, got "${wide}"`);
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
    <PhoneCoinRow coin={{ ...fresh, links: {} }} lane="new" quickBuy={{ amount: "5", coin: "SUI", enough: true, signs: false }} onQuickBuy={(coin) => pressed.push(`phone ${coin.key}`)} />
  </>));
  const cues = [...container.querySelectorAll("button")].filter((button) => button.getAttribute("aria-label")?.startsWith("First buy"));
  assert.equal(cues.length, 2, "one First buy press per row");
  for (const cue of cues) {
    assert.equal(cue.closest("a"), null, "outside the row link");
    await act(async () => cue.click());
  }
  assert.deepEqual(pressed, [`desktop ${fresh.key}`, `phone ${fresh.key}`]);
});

test("a never-traded coin with links keeps the First buy press whole, not squeezed by the links after it", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // Links moved to the end of the line, so the press stopped being its last part. The line's rule
  // truncates every part but the last to keep one row, which clipped away the `::after` that makes
  // the press's 44px hit area and cut the words "First buy"; and with both on a 130px line the age
  // shrank to no width at all, leaving its dot behind. The press ends the line now, so nothing
  // after it is squeezed to nothing or pushed out over the market cap. Holders are here too,
  // because the component must not rely on the lane's mapper to keep a bought coin from this state.
  const fresh = { ...priced, holders: 7, activity: { volume: { window: "24h", text: null, label: "No trades yet" }, firstBuy: true }, links: { x: "https://x.com/paper" } };
  await act(async () => root.render(
    <PhoneCoinRow coin={fresh} lane="new" quickBuy={{ amount: "5", coin: "SUI", enough: true, signs: false }} onQuickBuy={() => {}} />,
  ));
  const meta = container.querySelector("[data-one-line]");
  assert.ok(meta, "the phone row's line is held to one row");
  const parts = [...meta.children].map((part) => part.getAttribute("data-part"));
  // The press and the links together left the age no width at all, and its dot behind. The press wins
  // the room: the links are what this row gives up first, and the coin page still shows them.
  assert.deepEqual(parts, ["age", "first"]);
  const press = meta.querySelector('[data-part="first"]');
  assert.ok(press?.querySelector("button"), "the press is inside its own marked part, which the CSS spares");
  assert.ok((meta.textContent ?? "").startsWith(String(fresh.age)), `the age keeps its place before the press, got "${meta.textContent}"`);
  assert.equal(meta.querySelector(".lr-soc"), null, "the links give way to the press on this line");
});

test("the desktop First buy press keeps the room its hit area needs", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // `data-press` is what stops the line clipping the press's 44px `::after` and its focus ring. The
  // desktop row sets `oneLine` and never `compact`, so a condition that reads `compact` silently
  // drops the attribute here while the phone stays right. The phone row covers the other half.
  const fresh = { ...priced, activity: { volume: { window: "24h", text: null, label: "No trades yet" }, firstBuy: true } };
  await act(async () => root.render(<DesktopCoinRow coin={fresh} lane="new" quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => {}} />));
  const meta = container.querySelector(".k-row-main .k-row-sub")!;
  assert.ok(meta.querySelector("button"), "the never-traded desktop row has its First buy press");
  assert.ok(meta.hasAttribute("data-press"), "so the line gives the press its room");
});

test("a lane with no age shows two figures, because the room is the row's not the page's", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // Only the New lane spends a slot on the age. Graduating and graduated rows have that room back,
  // and cutting them to one figure would have taken away something they were already showing.
  const coin = { ...BOARD_NEW[0]!, holders: 10, holderChange: BUSY_HOLDER_CHANGE, activity: BUSY_ACTIVITY };
  await act(async () => root.render(<PhoneCoinRow coin={coin} lane="graduating" quickBuy={null} onQuickBuy={() => {}} />));
  const meta = container.querySelector(".k-row-main .k-row-sub");
  assert.ok(meta, "the row has its line");
  const parts = [...meta.querySelectorAll(":scope > [data-part]")].map((part) => part.getAttribute("data-part"));
  assert.ok(!parts.includes("age"), `a lane with no age spends no slot on it, got ${JSON.stringify(parts)}`);
  const figures = parts.filter((key) => key !== "trail" && key !== "lead");
  assert.equal(figures.length, 2, `two figures fit where the age does not, got ${JSON.stringify(parts)}`);
  // The trade count is wider than the holder count it would share the slot with, and this lane pins
  // its leader, so taking it here wraps the slot onto the clipped second line and the row loses the
  // holder count. jsdom has no layout, so the guard is the key: the count never reaches this lane.
  const slot = meta.querySelector('[data-part="turn"]');
  const sharing = slot ? [...slot.children].map((figure) => (figure.textContent ?? "").replace(/\s+/g, " ").trim()) : [];
  assert.ok(!sharing.some((text) => text.includes("trades")), `and never the trade count, got ${JSON.stringify(sharing)}`);
});

test("buys and sells never ride the narrow slot, at any turn", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // `19 buys \u00b7 8 sells` is wider than the whole line, so its turn would show an empty slot.
  const coin = { ...BOARD_NEW[0]!, age: "31m", holders: 10, holderChange: BUSY_HOLDER_CHANGE, activity: BUSY_ACTIVITY };
  await act(async () => root.render(<PhoneCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  const meta = container.querySelector(".k-row-main .k-row-sub")!;
  const said = (meta.querySelector(":scope > .vh")?.textContent ?? "").toLowerCase();
  assert.ok(!said.includes("buys"), `buys and sells stay on the wide line, got "${said}"`);
});

test("a never-traded coin with no age leaves the First buy press alone on the line, still whole", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // With no age the press is the line's only part, so it is the first part as well as the last. The
  // rule that truncates a too-wide first figure must not reach it: clipping a control cuts away the
  // `::after` that makes its 44px hit area and its focus ring, which a figure losing its tail does not.
  const fresh = { ...priced, age: null, activity: { volume: { window: "24h", text: null, label: "No trades yet" }, firstBuy: true } };
  await act(async () => root.render(
    <PhoneCoinRow coin={fresh} lane="new" quickBuy={{ amount: "5", coin: "SUI", enough: true, signs: false }} onQuickBuy={() => {}} />,
  ));
  const meta = container.querySelector("[data-one-line]");
  assert.ok(meta, "the phone row's line is held to one row");
  const parts = [...meta.children].map((part) => part.getAttribute("data-part"));
  assert.deepEqual(parts, ["first"], "the press is the only part, so it is both first and last");
  assert.ok(meta.querySelector('[data-part="first"] button'), "and it is still a press");
});

test("the List keeps the Blast mark beside the Quick Buy chip", async (t) => {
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
  assert.ok(rows[0]?.querySelector(".tr-bolt"), "the Blast mark stays beside the chip");
  assert.ok(rows[1]?.querySelector(".tr-bolt"), "and without one");
});

/*
 * A Trending name mark sits above the row's stretched link to show its tip, so it is itself a link
 * to its own row's coin: a press, a middle click or "Open in new tab" on it opens that coin. The
 * coin name and marks are reachable from the keyboard, so focus can open a mark's tip.
 */
test("Trending name marks are focusable links to their own row's coin", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const [first, second] = BOARD_TRENDING;
  assert.ok(first && second);
  await act(async () => root.render(
    <DesktopTrending label="Trending coins" liquidity={false} other="24h" timeframe="1h" sort={null} onSort={() => {}} onQuickBuy={() => {}}
      rows={[{ ...first, blast: true, coin: { ...first.coin, verified: true } }, { ...second, blast: true }]} />,
  ));
  const rows = [...container.querySelectorAll("[data-tr]")];
  const marks = [rows[0]?.querySelector(".tr-bolt"), rows[0]?.querySelector(".k-vb"), rows[1]?.querySelector(".tr-bolt")];
  assert.deepEqual(marks.map((mark) => mark?.tagName), ["A", "A", "A"]);
  assert.deepEqual(marks.map((mark) => mark?.getAttribute("href")), [first.coin.href, first.coin.href, second.coin.href], "each mark opens its own row's coin");
  for (const mark of marks) {
    assert.ok(mark instanceof window.HTMLAnchorElement);
    assert.equal(mark.tabIndex, 0, "Tab reaches the mark");
    assert.ok(mark.hasAttribute("data-base-ui-tooltip-trigger"), "focus can open the tip");
  }
});

/**
 * A measured zero is a reading, not a gap. The labelled `Holders` cell shows its `0`, the same
 * figure the coin page gives, so a coin whose only buyer sold out reads as counted rather than
 * broken; a count nobody has read keeps its empty cell and its reason. The inline holder line on a
 * row still drops a zero, which the row test above holds.
 */
test("a counted zero fills the Holders cell, an unread count leaves it empty", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const base = NEW_GRID[0]!;
  await act(async () => root.render(<ul>
    <DesktopCoinCard coin={{ ...base, holders: 0 }} quickBuy={null} onQuickBuy={() => {}} />
    <DesktopCoinCard coin={{ ...base, holders: null, statsPending: false }} quickBuy={null} onQuickBuy={() => {}} />
  </ul>));
  // The card draws its own `li`, so the two cards are the list's own children.
  const cell = (index: number) => [...container.querySelectorAll("ul > li")][index]!.querySelectorAll(".cell")[3]!;
  const drawn = (holder: Element) => {
    const copy = holder.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll(".vh")) hidden.remove();
    return (copy.querySelector(".value")?.textContent ?? "").trim();
  };
  assert.equal(cell(0).querySelector(".label")?.textContent, "Holders");
  assert.equal(drawn(cell(0)), "0", "nobody holding reads 0");
  // A counted figure is spoken once, by the card's link label; the cell adds no title of its own.
  assert.equal(cell(0).getAttribute("title"), null);
  assert.match([...container.querySelectorAll("ul > li")][0]!.querySelector("a")?.getAttribute("aria-label") ?? "", /0 holders/, "the card's label says the zero");
  assert.equal(drawn(cell(1)), "", "an unread count draws nothing");
  assert.equal(cell(1).getAttribute("title"), "Holders: no reading yet");
});

// Every desktop card keeps every stat cell's place (board 2026-12-09). A figure nobody knows goes with its
// word and leaves the reason as the cell's hover title, as a Trending row does; the cap row keeps its dash.
test("every desktop card keeps the same stat cells, and a word only over a figure", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const empty = { ...bare, young: false, change: null, marketCap: null, holders: null, activity: undefined, stats: undefined, creator: undefined };
  const coins = [...NEW_GRID, ...EDGE_COINS, empty];
  await act(async () => root.render(<>
    <ul data-variant="trending">{coins.map((coin, index) => <DesktopCoinCard coin={coin} key={index} quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => {}} />)}</ul>
    <ul data-variant="graduating">{coins.map((coin, index) => <DesktopCoinCard coin={coin} key={index} quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => {}} variant="graduating" />)}</ul>
  </>));
  const shown = (value: Element) => {
    const copy = value.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll(".vh")) hidden.remove();
    return copy.textContent;
  };
  for (const [variant, labels] of [["trending", "Vol 24h,Vol 5m,Txns 24h,Holders,Top 10,Dev"], ["graduating", "Holders,Vol 24h,Dev holds"]] as const) {
    for (const card of container.querySelectorAll(`ul[data-variant="${variant}"] > li`)) {
      const names = labels.split(",");
      const cells = [...card.querySelectorAll(".cell")];
      assert.equal(cells.length, names.length, `${variant} cells`);
      cells.forEach((cell, index) => {
        const value = shown(cell.querySelector(".value")!);
        // A coin nobody traded for a day keeps the cell, which names its last trade instead.
        const name = names[index] === "Vol 24h" && cell.querySelector(".lastTrade") ? "Last sell" : names[index];
        assert.equal(cell.querySelector(".label")!.textContent, value ? name : "", `${variant} ${names[index]}`);
      });
    }
  }
  const blank = container.querySelector('ul[data-variant="trending"] > li:last-child')!;
  // Each empty cell shows nothing, and says why to a pointer (title) and a screen reader (hidden text).
  assert.deepEqual([...blank.querySelectorAll(".cell > .value")].map(shown), ["", "", "", "", "", ""]);
  assert.deepEqual([...blank.querySelectorAll(".cell")].map((cell) => Boolean(cell.getAttribute("title"))), [true, true, true, true, true, true]);
  // With no trade count read, the card cannot claim the coin has no trades.
  assert.match(blank.querySelectorAll(".cell")[2]!.getAttribute("title")!, /24h trades: no reading yet/);
  const reasons = [...blank.querySelectorAll(".cap button[data-figure-explanation]")].map((button) => [button.textContent, button.getAttribute("aria-label")]);
  assert.deepEqual(reasons, [["—", "No market cap read for Paper Moon yet"], ["—", "Price change over the last 24 hours: no reading yet"]]);
});

test("a desktop card on the 5m window has one five-minute volume", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const coin = { ...NEW_GRID[0]!, holders: 12, activity: { ...BUSY_ACTIVITY, volume: { text: "$25", label: "$25 volume in 5 minutes", window: "5m" as const } } };
  await act(async () => root.render(<ul><DesktopCoinCard coin={coin} quickBuy={null} onQuickBuy={() => {}} /></ul>));
  const labels = [...container.querySelectorAll(".cell > .label")].map((label) => label.textContent);
  assert.equal(labels.filter((label) => label === "Vol 5m").length, 1, labels.join());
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

test("desktop Trending keeps its optional columns before their figures arrive, and confirmed zeros aligned", async (t) => {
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
  assert.ok(container.querySelector('[role="columnheader"].tr-hold'), "Holders keeps its column, so it never pops in");
  assert.ok(container.querySelector('[role="columnheader"].tr-liq'), "and so does Liquidity");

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
  // Optional figures leave their cells empty; required ones (price, change, market cap) keep their cell and say why.
  const sparseRow = container.querySelector("[data-tr]")!;
  for (const optional of [".tr-vol", ".tr-hold", ".tr-tx"]) {
    assert.equal(sparseRow.querySelector(`[role="cell"]${optional}`)?.textContent, "", optional);
  }
  const missingMove = sparseRow.querySelector('[role="cell"].tr-c2');
  assert.equal(missingMove?.textContent?.includes("\u2014"), false, "no dash for a missing change");
  assert.match(missingMove?.querySelector(".vh")?.textContent ?? "", /^No /, "a missing change says why");
  const columns = container.querySelectorAll('[role="columnheader"]').length;
  for (const row of container.querySelectorAll("[data-tr]")) {
    assert.equal(row.querySelectorAll('[role="cell"]').length, columns);
  }

  await render([sparse, confirmedZero], false);
  assert.deepEqual(holders(), ["", "0 holders"]);
  assert.equal(container.querySelector(".tr-liq"), null);
});

test("a Trending volume Home cannot state yet keeps an empty cell that says why, never a dash", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const reason = "1h volume: trades still being priced";
  const row = {
    coin: priced, rank: 1, sub: priced.symbol, blast: false, price: null, c1: null, c2: null, chartSay: "",
    volume: null, volumeLabel: reason, holders: null, liquidity: null, trades: null, quickBuy: null,
  };
  await act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity={false} rows={[row]} sort={null} onSort={() => {}} onQuickBuy={() => {}} />,
  ));
  const cell = container.querySelector('[data-tr] [role="cell"].tr-vol')!;
  assert.equal(cell.textContent?.includes("\u2014"), false, "no dash for a volume still being priced");
  assert.equal(cell.getAttribute("title"), reason, "the empty cell itself gives the reason on hover");
  assert.equal(cell.querySelector(".vh")?.textContent, reason, "and a screen reader hears it");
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

test("a presale's row says its fill is raised, never bonding, and names its backers once", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const sale = { ...bare, age: null, holders: null, progress: 42, activity: undefined, presale: { raised: "$42K", target: "$100K", backers: 12, clock: "6h left" } };
  const ring = () => container.querySelector("svg[role=img]")?.getAttribute("aria-label");
  const phoneName = async (backers: number) => {
    await act(async () => root.render(<PhoneCoinRow coin={{ ...sale, presale: { ...sale.presale, backers }, links: {} }} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
    return container.querySelector("a[aria-labelledby]")!.getAttribute("aria-labelledby")!.split(" ").map((id) => {
      const part = document.getElementById(id)!.cloneNode(true) as Element;
      part.querySelectorAll("[aria-hidden=true]").forEach((hidden) => hidden.remove());
      return part.textContent;
    }).join(" ");
  };
  for (const [backers, words] of [[0, "0 backers"], [1, "1 backer"], [12, "12 backers"]] as const) {
    const spoken = await phoneName(backers);
    assert.deepEqual(spoken.match(/\d+ backers?/g), [words]);
    assert.match(spoken, /42% raised.*6h left/);
  }
  assert.equal(ring(), "Raised 42%");
  await act(async () => root.render(<DesktopCoinRow coin={sale} lane="new" quickBuy={null} onQuickBuy={() => {}} />));
  assert.match(container.querySelector("a[aria-label]")!.getAttribute("aria-label")!, /42% raised, \$42K of \$100K, 12 backers, 6h left/);
  assert.equal(ring(), "Raised 42%");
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

test("the portfolio sheet and the swap's curve figures never stand a dash in for a missing figure", () => {
  const holding = {
    coin_type: "0x1::stone::STONE", symbol: "STONE", name: "Stone", icon_url: null, decimals: null, balance: "1",
    value_usd: null, value_usd_exact: null, basis_usd: null, basis_complete: true, basis_unavailable_reason: null, pnl_usd: null, pnl_multiple: null,
  } as unknown as Parameters<typeof portfolioCoinOf>[0];
  const rows = [portfolioCoinOf(holding, false), cashCoinOf("sui", { units: 1, usd: null }, false), cashCoinOf("usdc", { units: 1, usd: null }, false)];
  const drawn = JSON.stringify(rows);
  assert.equal(drawn.includes("\u2014"), false, `a dash in the portfolio: ${drawn}`);
  for (const row of rows) {
    assert.equal(row.value, "");
    assert.equal(row.gainMissing, undefined);
  }
  const priced = portfolioCoinOf({ ...holding, value_usd: "12.00" }, false);
  assert.ok(priced.gainMissing?.note, "a priced holding explains a missing cost basis");
  assert.equal(curveUsd(null, 9, "3.2"), "");
  assert.equal(curveUsd(1n, 9, null), "");
});

test("a held phone row keeps its age and one shared figure slot as Sell appears", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const coin = { ...BOARD_NEW[0]!, holders: 10, holderChange: BUSY_HOLDER_CHANGE, activity: BUSY_ACTIVITY };
  const quickSell = { onSell: () => {}, out: "SUI" as const, slippagePct: 5, held: true, disabled: false };
  const render = (held: boolean) => act(async () => root.render(
    <PhoneCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} quickSell={held ? quickSell : undefined} />
  ));
  const line = () => container.querySelector(".k-row-main .k-row-sub")!;
  const parts = () => [...line().querySelectorAll(":scope > [data-part]")].map(part => part.getAttribute("data-part"));
  await render(false);
  const pending = parts();
  await render(true);
  // CSS can hide age on a narrow line. Ownership must never reorder the parts.
  assert.deepEqual(parts(), pending);
  assert.deepEqual(pending.slice(0, 2), ["age", "turn"]);
  const meta = line();
  const sharing = [...meta.querySelector('[data-part="turn"] > *')!.children];
  assert.equal(sharing.length, 2, "volume and holders share the one slot");
  assert.equal(sharing.filter((figure) => figure.hasAttribute("data-on")).length, 1, "and one of them shows");
  // A narrow line still includes the age in the spoken label.
  const spoken = (container.querySelector(".k-row-main")?.parentElement?.textContent ?? "").replace(/\s+/g, " ");
  // The age itself, not the word: `includes("old")` was being satisfied by "h-old-ers" on this row.
  assert.ok(spoken.includes(`${coin.age} old`), `the row still speaks the age, got "${spoken}"`);
});

/** jsdom runs no CSS animation, so say it ended. */
async function slotClosed(face: Element) {
  assert.ok(face.hasAttribute("inert") && face.hasAttribute("data-leaving"), "only an inert face is left to leave");
  await act(async () => { face.dispatchEvent(new window.Event("animationend", { bubbles: true })); });
}

test("a pinned phone row keeps Sell space through a holdings refresh without keeping a live action", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    container.remove();
  });
  const render = (held: boolean, pinned = true) => act(async () => root.render(
    <PhoneCoinRow coin={BOARD_NEW[0]!} lane="new" pinned={pinned} quickBuy={null} onQuickBuy={() => {}}
      quickSell={{ held, disabled: !held, onSell: () => assert.fail("unexpected sale") }} />
  ));
  await render(true);
  const sell = () => container.querySelector<HTMLButtonElement>("button[data-card]");
  const live = sell();
  assert.ok(live);
  await render(false);
  assert.equal(live.isConnected, false);
  assert.ok(sell()?.closest("[inert]"));
  assert.ok(container.querySelector("[data-sell]"));
  await render(true);
  assert.equal(Boolean(sell()?.closest("[inert]")), false);
  await render(false);
  await render(false, false);
  // Off the pointer the empty slot closes, then goes.
  await slotClosed(sell()!);
  assert.equal(Boolean(sell()), false);
  assert.equal(container.querySelector("[data-sell]"), null);
  // Pin during the refresh, before any Sell slot exists.
  await render(false);
  await render(true);
  assert.equal(Boolean(sell()), false);
  assert.equal(container.querySelector("[data-sell]"), null);
  await render(true, false);
  assert.ok(sell());
});

test("the expanded phone grid distinguishes zero holders from an unavailable count", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });
  for (const holders of [0, null]) {
    await act(async () => root.render(
      <PhoneCoinCard expanded coin={{ ...BOARD_NEW[0]!, holders, activity: undefined }} quickBuy={null} onQuickBuy={() => {}} />
    ));
    assert.equal(container.textContent?.includes("Holders"), holders !== null);
    if (holders === 0) assert.ok(container.textContent?.includes("Holders0"));
    assert.doesNotMatch(container.textContent ?? "", /Buy \/ Sell|Vol |Unavailable/);
  }
});

test("a wallet refresh cannot move Grid Buy into a pinned Sell slot", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });
  const render = (held: boolean, pinned = true) => {
    const props = { pinned, quickSell: { held, onSell: () => assert.fail("stale sale") }, onQuickBuy: () => assert.fail("unexpected buy") };
    return act(async () => root.render(<>
      <ul><DesktopCoinCard coin={NEW_GRID[0]!} quickBuy={QUICK_BUY_2_SUI} {...props} /></ul>
      <PhoneCoinCard coin={BOARD_NEW[0]!} quickBuy={{ amount: "2", coin: "SUI", enough: true, signs: true }} {...props} />
    </>));
  };
  const sells = () => [...container.querySelectorAll<HTMLButtonElement>("button[data-card]")];
  await render(true);
  const previous = sells();
  assert.equal(previous.length, 2);
  await render(false);
  assert.ok(previous.every(button => !button.isConnected));
  assert.equal(sells().length, 2);
  for (const button of sells()) {
    assert.ok(button.hasAttribute("inert"));
    await act(() => button.click());
    assert.equal(document.querySelector('[role="menu"]'), null);
  }
  await render(false, false);
  for (const button of sells()) await slotClosed(button);
  assert.equal(sells().length, 0);
  await render(false);
  await render(true);
  assert.equal(sells().length, 0);
  await render(true, false);
  assert.equal(sells().length, 2);
});

test("a delayed sell result reaches the matching phone and desktop cards and rows without replaying the fill", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const sell = { id: 1, side: "sell", usd: "3.08", sellPosition: "150:2:3:0" } as const;
  const render = (pop: Parameters<typeof DesktopCoinCard>[0]["pop"]) => {
    const props = { quickBuy: null, onQuickBuy: () => {}, pop };
    return act(async () => root.render(<>
      <DesktopCoinCard coin={priced} {...props} />
      <PhoneCoinCard coin={BOARD_NEW[0]!} {...props} />
      <DesktopCoinRow coin={priced} lane="new" {...props} />
      <PhoneCoinRow coin={BOARD_NEW[0]!} lane="new" {...props} />
    </>));
  };
  await render(sell);
  const bubbles = [...container.querySelectorAll(".hm-pop")];
  assert.equal(bubbles.length, 2);
  assert.equal(bubbles[0]?.textContent, "Sold $3.08");
  assert.equal(container.querySelector("[data-result]"), null);
  const sellReturn = { costAtoms: "1", proceedsAtoms: "3" };
  await render({ ...sell, sellReturn });
  assert.equal(container.querySelectorAll('[data-result="gain"]').length, 4);
  assert.equal(container.querySelectorAll('a[aria-description*="3×"]').length, 4);
  assert.deepEqual([...container.querySelectorAll(".hm-pop")], bubbles);
  await render({ ...sell, id: 2, side: "buy", sellReturn });
  assert.equal(container.querySelector("[data-result]"), null);
});

test("Trending keeps trend, cap and change together, labels the real period and preserves sorting", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const base = BOARD_TRENDING[0]!;
  const rows = [
    { ...base, coin: { ...base.coin, progress: 99.99, sparkPeriod: "24h" as const }, chartTrend: "flat" as const },
    { ...BOARD_TRENDING[1]!, coin: { ...BOARD_TRENDING[1]!.coin, spark: undefined } },
    { ...BOARD_TRENDING[5]!, coin: { ...BOARD_TRENDING[5]!.coin, sparkPeriod: "24h" as const, sparkSpan: "3h" } },
  ];
  const sorts: string[] = [];
  await act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity rows={rows}
      sort={{ key: "vol", asc: false }} onSort={(key) => sorts.push(key)} onQuickBuy={() => {}} />,
  ));
  const headers = [...container.querySelectorAll('[role="columnheader"]')];
  assert.deepEqual(headers.slice(2, 8).map((header) => header.textContent), ["Trend 24h", "Market cap", "1h", "24h", "Vol 1h", "Holders"]);
  assert.equal(headers[6]?.getAttribute("aria-sort"), "descending");
  await act(async () => {
    for (const index of [3, 4, 6, 7]) headers[index]!.querySelector("button")!.click();
  });
  assert.deepEqual(sorts, ["mc", "c1", "vol", "hold"]);
  const [curve, pool, launch] = container.querySelectorAll("[data-tr]");
  assert.equal(curve!.querySelector(".tr-sp > [aria-hidden]:not(svg)"), null, "the head already says 24h");
  assert.equal(launch!.querySelector(".tr-sp > [aria-hidden]:not(svg)")?.textContent, "3h", "a shorter line names its own span");
  assert.equal(curve!.querySelector(".k-spark")?.getAttribute("data-trend"), "flat");
  assert.match(curve!.querySelector(".tr-cap")!.textContent!, /Bonding 99%/);
  assert.equal(pool!.querySelector(".k-spark"), null);
  assert.doesNotMatch(pool!.textContent!, /Graduated|Bonding/);
  assert.match(launch!.textContent!, /Graduated/);
  const show = (timeframe: "1h" | "6h", row: Parameters<typeof DesktopTrending>[0]["rows"][number]) => act(async () => root.render(
    <DesktopTrending label="Trending coins" timeframe={timeframe} other="24h" liquidity={false} rows={[row]} sort={null} onSort={() => {}} onQuickBuy={() => {}} />,
  ));
  const spanOf = () => container.querySelector(".tr-r .tr-sp > [aria-hidden]:not(svg)")?.textContent;
  await show("6h", { ...base, coin: { ...base.coin, sparkPeriod: "6h" } });
  assert.equal(container.querySelector('[role="columnheader"].tr-sp')?.textContent, "Trend 6h");
  assert.equal(spanOf(), undefined);
  await show("6h", { ...base, coin: { ...base.coin, sparkPeriod: "24h" } });
  assert.equal(spanOf(), "24h", "a day's line on the 6h timeframe says so");
  // A launch keeps the second line before its progress lands; an outside coin has none to keep.
  const capLines = () => container.querySelector(".tr-r .tr-cap")!.querySelectorAll('[class*="stage"]').length;
  await show("1h", { ...base, blast: true, coin: { ...base.coin, kind: "bonding", presale: undefined, progress: null } });
  assert.equal(capLines(), 1);
  await show("1h", { ...base, blast: false, coin: { ...base.coin, kind: "graduated", presale: undefined, progress: null } });
  assert.equal(capLines(), 0);
});

test("phone Trending keeps rank, window and stage in the Launches row", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const coin = { ...BOARD_NEW[0]!, progress: 48.9, holders: 43, activity: BUSY_ACTIVITY, spark: BOARD_TRENDING[0]!.coin.spark, sparkPeriod: "1h" as const };
  const shared = { lane: "new" as const, onQuickBuy: () => {}, quickBuy: null };
  await act(async () => root.render(<>
    <PhoneCoinRow coin={coin} trending={{ rank: 7, blast: true }} {...shared} />
    <PhoneCoinRow coin={{ ...coin, holders: null, progress: null, activity: undefined, spark: [1] }} detailsPending trending={{ rank: 8, blast: false }} {...shared} />
    <PhoneCoinRow coin={coin} {...shared} />
  </>));
  const [full, pending, ordinary] = container.querySelectorAll(".m-qbw");
  assert.match(full!.textContent!, /#7/);
  assert.match(full!.textContent!, /\$1.7K/);
  assert.match(full!.textContent!, /Bonding 48%/);
  assert.match(full!.textContent!, /43 holders/);
  assert.equal(full!.querySelectorAll(".k-spark").length, 1);
  assert.match(pending!.textContent!, /#8/);
  assert.doesNotMatch(pending!.textContent!, /Bonding|Graduated|Vol 24h/);
  assert.equal(pending!.querySelector(".k-qbuy,.k-spark"), null);
  assert.equal(ordinary!.querySelectorAll(".k-spark").length, 1);
  assert.doesNotMatch(ordinary!.textContent!, /#7/);
});

test("Trending has a single coin link with inline signals and independent actions", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let buys = 0;
  const render = (lane: "new" | "graduated", window: string, text: string) => {
    const coin = {
      ...BOARD_NEW[0]!, kind: lane === "new" ? "bonding" as const : "graduated" as const,
      progress: lane === "new" ? 51 : null, holders: 43, spark: BOARD_TRENDING[0]!.coin.spark, sparkPeriod: "24h" as const,
      activity: { volume: { window, text, label: `${text} traded over ${window}` } },
    };
    return act(async () => root.render(<PhoneCoinRow coin={coin} lane={lane} trending={{ rank: 1, blast: true }}
      onQuickBuy={() => { buys++; }} quickBuy={{ amount: "2", coin: "SUI", enough: true, signs: true }} />));
  };
  for (const lane of ["new", "graduated"] as const) {
    await render(lane, "1h", "$100");
    const link = container.querySelector<HTMLAnchorElement>(".k-row a[href]")!;
    assert.equal(container.querySelectorAll("a[href]").length, 1);
    assert.equal(link.tabIndex, 0);
    assert.ok(container.querySelector(".k-row [data-signals] .k-spark"));
    assert.equal(link.querySelector("button"), null);
    const name = link.getAttribute("aria-labelledby")!.split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
    assert.match(name, /\$100 traded over 1h/);
    assert.match(name, /43 holders/);
    assert.match(name, lane === "new" ? /Bonding 51%/ : /Graduated/);
    assert.match(name, /Trend 24h/);
    const buy = container.querySelector<HTMLButtonElement>("button.k-qbuy")!;
    assert.equal(buy.closest("a"), null);
    await act(() => buy.click());
    await render(lane, "1h", "$200");
    assert.match(container.textContent!, /\$200 traded over 1h/);
    await render(lane, "5m", "$300");
    assert.match(container.textContent!, /\$300 traded over 5m/);
  }
  assert.equal(buys, 2);
});

test("Paid opens its own explanation on Trending rows and cards, then expires without moving the trade action", async (t) => {
  const { PaidTrending } = await import("./PaidMark.tsx");
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });
  const [organic, paid] = [BOARD_TRENDING[0]!, BOARD_TRENDING[1]!];
  const shared = { onQuickBuy: () => assert.fail("a paid disclosure must not buy"), quickBuy: null };
  const end = Date.now() + 60_000;
  const render = (nowMs: number) => act(async () => root.render(<>
    <PaidTrending nowMs={nowMs} until={new Map([[paid.coin.key, end]])}>
      <DesktopTrending label="Trending coins" timeframe="1h" other="24h" liquidity rows={[organic, paid]}
        sort={null} onSort={() => {}} onQuickBuy={shared.onQuickBuy} />
      <DesktopCoinCard coin={paid.coin} {...shared} />
      <PhoneCoinRow coin={{ ...BOARD_NEW[0]!, key: paid.coin.key }} lane="new" trending={{ rank: 2, blast: true }} {...shared} />
      <PhoneCoinRow coin={{ ...BOARD_GRADUATED[0]!, key: paid.coin.key }} lane="graduated" trending={{ rank: 2, blast: false }} {...shared} />
      <PhoneCoinCard coin={{ ...BOARD_NEW[0]!, key: paid.coin.key }} {...shared} />
    </PaidTrending>
    <PhoneCoinRow coin={{ ...BOARD_NEW[0]!, key: paid.coin.key }} lane="new" {...shared} />
  </>));
  await render(end - 60_000);
  const selector = 'button[aria-label^="Boosted"]';
  const marks = [...container.querySelectorAll<HTMLButtonElement>(selector)];
  assert.equal(marks.length, 5);
  assert.ok(marks.every((mark) => mark.textContent === "" && mark.querySelector("svg")));
  assert.equal(container.querySelector("[data-tr]")!.querySelector(selector), null);
  assert.equal(container.querySelectorAll(".m-qbw")[2]!.querySelector(selector), null);
  assert.ok(marks.every((mark) => !mark.closest("a")));
  await act(() => marks[2]!.click());
  const popup = await waitFor(() => document.querySelector('[role="dialog"][aria-label*="paid for this place"]'), "boost explanation");
  assert.match(popup.textContent!, /First place is always earned/);
  await render(end);
  assert.equal(container.querySelector(selector), null);
});

test("a boosted coin that earned first place carries no mark on its cards", async () => {
  const { PaidTrending } = await import("./PaidMark.tsx");
  const [{ coin }, props] = [BOARD_TRENDING[0]!, { onQuickBuy: () => {}, quickBuy: null }];
  assert.doesNotMatch(renderToStaticMarkup(<PaidTrending nowMs={0} until={new Map([[coin.key, 1]])} sourceRanks={new Map([[coin.key, 1]])}>
    <DesktopCoinCard coin={coin} {...props} />
    <PhoneCoinCard coin={{ ...BOARD_NEW[0]!, key: coin.key }} {...props} />
  </PaidTrending>), /Boosted/);
});

test("filtering out the leader or holding a slot keeps the paid coin's source rank", async (t) => {
  const { PaidTrending } = await import("./PaidMark.tsx");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(() => root.unmount()); container.remove(); });
  const first = BOARD_TRENDING[0]!;
  const second = BOARD_TRENDING[1]!;
  const nowMs = Date.now();
  const end = nowMs + 60_000;
  const render = (leader: typeof first, paid: typeof first, filtered: boolean) => act(async () => {
    const rows = (filtered ? [paid] : [leader, paid]).map((row, i) => ({ ...row, rank: i + 1 }));
    root.render(<PaidTrending until={new Map([[paid.coin.key, end]])} nowMs={nowMs}
      sourceRanks={new Map([[leader.coin.key, 1], [paid.coin.key, 2]])}>
      <DesktopTrending label="Trending coins" timeframe="1h" other="24h" rows={rows}
        liquidity={false} sort={null} onSort={() => {}} onQuickBuy={() => {}} />
      <PhoneCoinRow coin={{ ...BOARD_NEW[0]!, key: paid.coin.key }} lane="new" trending={{ rank: 1, blast: true }}
        quickBuy={null} onQuickBuy={() => {}} />
    </PaidTrending>);
  });
  const ranks = () => [...container.querySelectorAll(".tr-c0")].map((cell) => cell.textContent);
  await render(first, second, true);
  assert.deepEqual(ranks(), ["2"], "the first filtered row retains its unfiltered rank");
  assert.match(container.querySelector(".m-qbw")!.textContent!, /#2/);
  assert.ok(container.querySelector('.m-qbw button[aria-label^="Boosted"]'));
  await render(first, second, false);
  const held = container.querySelector("[data-list-row]")!;
  await act(() => held.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  await render(second, first, false);
  assert.equal(container.querySelector("[data-list-row]"), held);
  assert.deepEqual(ranks(), ["2", "1"], "a stationary click target is not a stationary rank");
});

test("coin preview groups matching history and trade amounts apart from holder snapshots", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const render = (coin: typeof priced) => act(async () => root.render(
    <DesktopCoinRow coin={coin} lane="new" quickBuy={null} onQuickBuy={() => {}} />,
  ));
  const activity = {
    volume: { window: "24h", text: "$4.3K", label: "24h volume $4.3K" },
    flow: { bought: "$2,093", sold: "$2,234" },
    trades: { text: "82", label: "82 trades in the last 24 hours" },
    largest: "6.29%",
  };
  const coin = { ...priced, spark: [1, 2, 1], sparkPeriod: "24h" as const, holders: 35, activity };
  await render(coin);
  await act(() => container.querySelector(".k-qb")!.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  const sections = () => [...container.querySelectorAll("[data-base-ui-portal] section")];
  const headings = () => sections().map(section => section.querySelector("h3")?.textContent);
  assert.deepEqual(headings(), ["Last 24 hours", "Holder snapshot"]);
  assert.ok(sections()[0]!.querySelector(".k-spark"));
  assert.match(sections()[0]!.textContent!, /Total volume\$4.3KBuy volume\$2,093Sell volume\$2,234Trades82/);
  assert.match(sections()[1]!.textContent!, /Holders35Largest holder6.29%Risk/);
  assert.match(container.querySelector("[aria-description]")!.getAttribute("aria-description")!, /Last 24 hours. Buy volume \$2,093. Sell volume \$2,234/);

  await render({ ...coin, activity: {
    volume: { window: "1h", text: "$10", label: "1h priced volume", partial: true },
    flow: { bought: "$10", sold: null },
  } });
  assert.deepEqual(headings(), ["Chart · 24h", "Last 1 hour", "Holder snapshot"]);
  assert.ok(!sections()[1]!.querySelector(".k-spark"));
  assert.match(sections()[1]!.textContent!, /Priced volume\$10Buy volume\$10$/);
  await render({ ...coin, activity: undefined, spark: undefined });
  assert.deepEqual(headings(), ["Holder snapshot"]);

  // Still in presale: no market and no holders, so the card tells the raise.
  await render({ ...coin, activity: undefined, spark: undefined, holders: null, priceUsd: null, progress: 42.4,
    presale: { raised: "$4.2K", target: "$10K", backers: 12, clock: "6h left", allowlisted: true } });
  assert.deepEqual(headings(), ["Presale"]);
  assert.match(sections()[0]!.textContent!, /Raised\$4\.2K · 42%Target\$10KStatus6h leftBackers12Open toAllowlist$/);
});

test("Home grades a live bonding curve even if the Home row says migrated, with or without Top 10", async t => {
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { PreviewRisk } = await import("../../../social/app-home/desktop/PreviewRisk.tsx");
  const { COIN_FIXTURE, curvePoolBody } = await import("../../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts");
  const { coinType, launchId } = COIN_FIXTURE;
  const body = curvePoolBody("live", Date.now());
  const pool = body.pool as { launch: { allocation_plan: Record<string, unknown> } };
  const plan = pool.launch.allocation_plan;
  plan.curve_meme_bps = "1100";
  plan.recipients = [{ recipient: { destination: "0x" + "4".repeat(64), vesting_terms: null }, meme_bps: "6900", quote_bps: "0" }];
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const requests = t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    assert.equal(String(url), `/api/launchpad/market/pools/blast_curve/${launchId}`);
    return Response.json(body);
  });
  const { fixtureMarket } = await import("../../../../../test/fixtures/presale-pages/market-fixtures.ts");
  // X69's Home read reports migrated on the row while its actual curve is still 65% full.
  const row = { ...fixtureMarket(40), last_trade_ms: null, launch_id: launchId, lifecycle: "migrated", venue: "blast_curve", presale_id: null, top_holders: { holders: [], share_bps: null },
    curve: { lifecycle: "live" as const, progress_bps: 6548, quote_remaining: "2381594386106010" } };
  const coin = { ...priced, kind: "graduating" as const, address: coinType, stats: undefined };
  await act(async () => root.render(withQueryClient(client,
    <DesktopCoinRow coin={coin} lane="graduating" holderRisk={<PreviewRisk coin={coin} row={row} />}
      pop={{ id: 1, side: "sell", usd: "3.08" }} quickBuy={null} onQuickBuy={() => {}} />,
  )));
  assert.equal(requests.mock.callCount(), 0);
  const trigger = container.querySelector(".k-qb")!;
  const hover = () => act(() => trigger.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  // A slow machine must not turn a flyover into a stay, so the clock moves by hand until the preview closes.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await hover();
  assert.ok(container.querySelector('[data-level="pending"]'));
  await act(() => trigger.dispatchEvent(testEvent("pointerout", { pointerType: "mouse", relatedTarget: container })));
  for (let ms = 0; ms < 190 && container.querySelector("[data-level]"); ms += 10) await act(async () => t.mock.timers.tick(10));
  await waitFor(() => !container.querySelector("[data-level]"), "closed preview");
  await act(async () => t.mock.timers.tick(1_000));
  assert.equal(requests.mock.callCount(), 0, "passing over a row does not start a read");
  t.mock.timers.reset();
  await hover();
  const risk = () => container.querySelector('[data-level="Extreme"]');
  await waitFor(risk, "Extreme graduation risk", 2000);
  assert.equal(requests.mock.callCount(), 1);
  assert.equal(risk()?.textContent, "Extreme");
  assert.match(container.querySelector("[data-base-ui-portal]")!.textContent!, /Supply to one wallet at graduation.*69%/);
  const link = container.querySelector("a[aria-label]")!;
  assert.doesNotMatch(link.getAttribute("aria-description") ?? "", /Unrated/);
  const description = link.getAttribute("aria-describedby")!.split(" ").map(id => document.getElementById(id)!.textContent).join(" ");
  assert.match(description, /Sell −\$3.08.*RiskExtreme.*69%/);
  const updated = { ...coin, stats: { top10: { value: 830, text: "8.3%", say: "Top 10 hold 8.3%" } } };
  await act(async () => root.render(withQueryClient(client,
    <DesktopCoinRow coin={updated} lane="graduating" holderRisk={<PreviewRisk coin={updated} row={row} />}
      quickBuy={null} onQuickBuy={() => {}} />,
  )));
  assert.match(container.querySelector("[data-base-ui-portal]")!.textContent!, /RiskExtreme.*69%.*Top 108.3%/);
  assert.equal(requests.mock.callCount(), 1);
});

test("Home uses the coin page bands and never grades the Dev sold sort value as a share", async () => {
  const { previewChecks } = await import("../../../social/app-home/desktop/preview-checks.ts");
  const { judgedChecks } = await import("../../../social/bonding/coin-risk.ts");
  const { fixtureMarket } = await import("../../../../../test/fixtures/presale-pages/market-fixtures.ts");
  const row = { ...fixtureMarket(40), last_trade_ms: null, launch_id: null, lifecycle: "live", venue: "cetus", presale_id: null, top_holders: { holders: [], share_bps: null } };
  const dev = { text: "Dev sold", sold: true, value: 10_001, say: "The dev has sold" } as const;
  const grade = (value: number, old = false, sales = { devBoughtBps: "500", devSoldBps: "100" }) => judgedChecks(previewChecks({
    coin: { ...priced, stats: { dev, top10: { text: "share", value, old: old || undefined, say: "Top 10" } } },
    row, health: { devBps: 100, devSold: true, old, ...sales },
  }), "none").level;
  assert.equal(grade(830), "ok");
  assert.equal(grade(2500), "watch");
  assert.equal(grade(4000), "risk");
  assert.equal(grade(4000, true), null);
  assert.equal(grade(830, false, { devBoughtBps: "500", devSoldBps: "300" }), "risk");
  assert.equal(grade(830, false, { devBoughtBps: "20", devSoldBps: "15" }), null);
  const missingShare = previewChecks({
    coin: { ...priced, stats: { dev, top10: { text: "8.3%", value: 830, say: "Top 10" } } },
    row, health: { devBps: null, devSold: true },
  });
  assert.equal(judgedChecks(missingShare, "none").level, null);

  // The coin page and the preview warn on the same facts. A lane's row lacks a graduated coin's swaps
  // and pool, so the preview reads the coin for them.
  const { beforeGraduation, missesPool } = await import("../../../social/app-home/desktop/preview-checks.ts");
  const coin = { ...priced, stats: { top10: { text: "8.3%", value: 830, say: "Top 10" } } };
  const at = row.activity.to_ms;
  const day = 86_400_000;
  const swaps = (count: number, to_ms = at) => ({ scope: "cetus_bluefin" as const, count, market_checkpoint: 1, to_ms });
  const idle = { ...row, holders: 40, holders_as_of_ms: at, activity: { ...row.activity, latest_ms: null, buyers: 0, sellers: 0 } };
  const pool = (usd: string, reserves_as_of_ms = at) => ({ chain: "sui" as const, pool_key: "cetus:pool", usd, reserves_as_of_ms });
  type Shown = Parameters<typeof previewChecks>[0];
  const level = (from: Shown["row"], detail?: Parameters<typeof previewChecks>[1], more: Partial<Shown> = {}) => judgedChecks(previewChecks({ coin, row: from, ...more }, detail), "none").level;
  assert.equal(level(idle), "ok");

  // The newest day decides: a trade an older read counted may have left the day since.
  assert.equal(level(idle, { ...idle, dex_swaps: swaps(0) }), "watch");
  assert.equal(level({ ...idle, dex_swaps: swaps(1, at - 120_000) }, { ...idle, dex_swaps: swaps(0) }), "watch");
  assert.equal(level({ ...idle, dex_swaps: swaps(0) }, { ...idle, dex_swaps: swaps(1, at - 120_000) }), "watch");
  assert.equal(level({ ...idle, dex_swaps: swaps(0, at - 120_000) }, { ...idle, dex_swaps: swaps(1) }), "ok");
  assert.equal(level({ ...idle, last_trade_ms: at - 60_000 }, { ...idle, dex_swaps: swaps(0) }), "ok", "the row saw a trade");
  assert.equal(level(idle, { ...idle, dex_swaps: swaps(0) }, { live: { holders: 40, tradedSinceMs: at - 60_000 } }), "ok", "the live feed saw a trade");
  assert.equal(level(idle, { ...idle, dex_swaps: swaps(0) }, { live: { holders: 40, tradedSinceMs: at - day - 120_000 } }), "watch", "a live count that has left the day");
  const unborn = { ...idle, launched_ms: null, opened_ms: null };
  assert.equal(level({ ...unborn, last_trade_ms: at - 2 * day }, { ...unborn, dex_swaps: swaps(0) }), "ok", "an unknown age proves no quiet day, as on the coin page");

  // The newest holder count decides, each with its own date, by checkpoint where both have one.
  const counted = (holders: number, market_checkpoint: number, as_of_ms: number) => ({ ...idle, holders, holders_as_of_ms: as_of_ms, holder_observation: { holders, market_checkpoint, as_of_ms } });
  assert.equal(level(idle, undefined, { live: { holders: 9, holdersAtMs: at + 1 } }), "watch");
  const fresh = { ...idle, holders: 3, launched_ms: at - 60_000 };
  assert.equal(level(fresh), "ok", "few holders is no warning on a coin's first day");
  assert.equal(level(fresh, { ...fresh, activity: { ...fresh.activity, to_ms: at + day } }), "watch", "the newer read is past that day");
  assert.equal(level(counted(40, 100, at), counted(1, 101, at)), "watch");
  assert.equal(level(counted(1, 100, at), counted(40, 101, at)), "ok");
  assert.equal(level(idle, { ...idle, holders: 1, holders_as_of_ms: at + 1 }, { live: { holders: null, holdersAtMs: at + 2 } }), "watch", "a frame that could not count dates no older count");
  assert.equal(level(counted(40, 100, at), counted(1, 101, at), { live: { holders: 40, holdersAtMs: at, holdersCheckpoint: 102 } }), "ok");
  // So does the newest holder list, by its read's clock. The server may reuse a measurement for half a minute,
  // so between two reads closer than that the higher share stands.
  const later = at + 60_000;
  const readAt = (to_ms: number) => ({ ...idle, activity: { ...idle.activity, to_ms } });
  const led = (bps: number, from = idle) => ({ ...from, top_holders: { share_bps: null, holders: [{ ...fixtureMarket(1).top_holders.holders[0]!, share_bps: bps }] } });
  const largest = (from: Shown["row"], detail: Parameters<typeof previewChecks>[1]) => previewChecks({ coin, row: from }, detail).largest?.value;
  assert.equal(largest(led(4_000), led(300, readAt(at - 1))), 4_000);
  assert.equal(largest(led(300), led(4_000, readAt(at + 1))), 4_000);
  assert.equal(largest(led(4_000), led(300, readAt(later))), 300);
  assert.equal(largest(led(300), led(4_000, readAt(at - 60_000))), 300, "a read that waited in the cache");
  assert.equal(level(led(200), led(1_100, readAt(at + 1)), { live: { holders: 40 } }), "risk", "a frame has no holder list, so it leaves the read's");

  // Top 10 and Dev from two reads: the later one wins, dated by the read a row still holds them from.
  const stats = (top10_bps: number, dev = { bps: 0, sold: false }) => ({ top10_bps, net_usd: null, dev });
  const topped = (bps: number, to_ms: number) => ({ ...readAt(to_ms), trader_stats: stats(bps) });
  const high = { ...coin, stats: { top10: { text: "41.0%", value: 4_100, say: "Top 10" } } };
  const fromRead = { health: { fromRead: { top10: true, dev: true } as const } };
  assert.equal(level(idle, topped(4_100, later), fromRead), "risk");
  assert.equal(level(idle, topped(4_100, at - 60_000), fromRead), "ok");
  assert.equal(level(idle, topped(1_100, later), { ...fromRead, coin: high }), "ok");
  assert.equal(level(idle, topped(1_100, at + 6), { ...fromRead, coin: high }), "risk", "too close to tell");
  assert.equal(level(idle, { ...topped(1_100, later), traderStatsAsOfMs: at }, { ...fromRead, coin: high }), "risk", "a later read that still holds an older share");
  // No frame dates its shares, so between a frame and a read the one that warns more stands, whichever came last.
  for (const to_ms of [at - 60_000, later]) {
    assert.equal(level(idle, topped(4_100, to_ms)), "risk");
    assert.equal(level(idle, topped(1_100, to_ms), { coin: high }), "risk");
  }
  // Nor does a frame hide the row's own read under it.
  assert.equal(level({ ...idle, trader_stats: stats(4_100) }), "risk");
  assert.equal(level({ ...idle, trader_stats: stats(4_100) }, topped(1_100, at - 60_000)), "risk");
  assert.equal(level({ ...idle, trader_stats: stats(4_100) }, topped(1_100, later)), "ok", "a later read settles it");

  // Only a frame measures how much the dev sold: a read that saw less of the sale never clears it.
  const sold = { health: { devBps: 200, devSold: true, devBoughtBps: "500", devSoldBps: "300" } };
  const devRead = (bps: number, soldAny = true) => ({ ...readAt(later), trader_stats: stats(830, { bps, sold: soldAny }) });
  assert.equal(level(idle, undefined, sold), "risk");
  for (const detail of [devRead(200), devRead(100), devRead(450, false)]) assert.equal(level(idle, detail, sold), "risk");
  assert.equal(level(idle, devRead(1_300), sold), "risk", "a larger holding");
  const unsold = { health: { devBps: 200, devSold: false } };
  assert.equal(level(idle, devRead(200, false), unsold), "ok");
  assert.equal(level(idle, devRead(100), unsold), null, "the dev sold since, and nobody measured how much");
  const soldSome = { health: { devBps: 200, devSold: true, devBoughtBps: "500", devSoldBps: "100" } };
  assert.equal(level({ ...idle, trader_stats: stats(830, { bps: 210, sold: true }) }, undefined, soldSome), "ok", "the frame measured the sale the read only knows of");
  assert.equal(level({ ...idle, trader_stats: stats(830, { bps: 1_300, sold: true }) }, undefined, soldSome), "risk");
  assert.equal(level({ ...idle, trader_stats: stats(830, { bps: 1_300, sold: true }) }, undefined, { health: { devBps: null, devSold: null } }), "ok", "a frame that no longer knows the dev brings no old one back");
  const sale = { health: { devBps: 0, devSold: true } };
  assert.equal(level({ ...idle, holders: 4 }, undefined, sale), "watch", "an unmeasured sale hides Low, never a warning");
  assert.equal(level(idle, undefined, sale), null);

  // Largest holder leaves the launcher out only while it is the dev the Dev row grades.
  const launcher = `0x${"a1".repeat(32)}`;
  const creator = { address: launcher, callsign: null, x_handle: null, avatar_url: null, x_followers: null, launches: 0, graduated: 0 };
  const launched = (devBps: number | null, held = [1_300, 100]) => ({
    ...led(100), creator, trader_stats: { ...stats(830), dev: devBps === null ? null : { bps: devBps, sold: false } },
    top_holders: { share_bps: null, holders: held.map((share_bps, index) => ({ ...fixtureMarket(1).top_holders.holders[0]!, share_bps, actor: { type: "address" as const, address: index ? `0x${"b2".repeat(32)}` : launcher, short: "" } })) },
  });
  const cached = { health: { fromRead: { top10: true, dev: true } as const } };
  assert.equal(previewChecks({ coin, row: launched(1_300), ...cached }).largest?.value, 100);
  // Two wallets a hair apart: the bigger one always counts.
  assert.equal(previewChecks({ coin, row: launched(1_000, [1_005, 1_000]), ...cached }).largest?.value, 1_005);
  assert.equal(previewChecks({ coin, row: launched(1_010, [1_005, 1_010]), ...cached }).largest?.value, 1_010);
  for (const dev of [1_299, 100, null]) {
    assert.equal(previewChecks({ coin, row: launched(dev), ...cached }).largest?.value, 1_300, "it passed the coin on");
    assert.equal(level(launched(dev), undefined, cached), "risk");
    assert.equal(level({ ...idle, creator }, launched(dev), cached), "risk", "the coin's own read says so too");
  }

  // The pool's newest dollars, and only that pool's.
  const inPool = { ...idle, pool_key: "cetus:pool" };
  assert.equal(level(idle, { ...idle, pool_liquidity: pool("913") }), "risk");
  assert.equal(level({ ...inPool, pool_liquidity: pool("7500", at - 120_000) }, { ...idle, pool_liquidity: pool("913") }), "risk");
  assert.equal(level({ ...inPool, pool_liquidity: pool("7500") }, { ...idle, pool_liquidity: pool("913", at - 120_000) }), "ok");
  assert.equal(level({ ...idle, pool_key: "bluefin:pool" }, { ...idle, pool_liquidity: pool("913") }), "ok", "another pool's dollars");
  assert.equal(missesPool(idle), true);
  assert.equal(missesPool({ ...inPool, dex_swaps: swaps(0), pool_liquidity: pool("7500") }), false);
  assert.equal(missesPool({ ...idle, lifecycle: "migrated", venue: "momentum" }), false, "no read covers its pool");

  // A live frame closes the curve before any read names the pool (`closedCurve`).
  const curve = { lifecycle: "live" as const, progress_bps: 9_000, quote_remaining: "1" };
  const bonding = { ...idle, venue: "blast_curve", curve };
  const graduated = { ...bonding, lifecycle: "migrated", pool_key: null, curve: { ...curve, lifecycle: "migrated" as const, progress_bps: 10_000 } };
  assert.equal(missesPool(bonding), false);
  assert.equal(missesPool(graduated), true);
  assert.equal(beforeGraduation(graduated, bonding), true);
  assert.equal(beforeGraduation(graduated, { ...inPool, lifecycle: "migrated" }), false);
  assert.equal(level(graduated, { ...inPool, pool_liquidity: pool("913") }), "risk");
});

test("Home reads a graduated sale's pool once, by the sale page's key, and only for a preview that stays open", async t => {
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { onlineManager } = await import("@tanstack/react-query");
  const { PreviewRisk } = await import("../../../social/app-home/desktop/PreviewRisk.tsx");
  const { fixtureMarket } = await import("../../../../../test/fixtures/presale-pages/market-fixtures.ts");
  const { coinsByIdsQuery } = await import("../../../social/coin-home/home-client.ts");
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { onlineManager.setOnline(true); await act(async () => root.unmount()); client.clear(); container.remove(); });
  const sale = fixtureMarket(40);
  const row = { ...sale, last_trade_ms: null };
  const at = row.holders_as_of_ms!;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: at });
  const asked: string[] = [];
  let answer = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(url), "https://blast.test");
    asked.push(pathname);
    // Linked wallets do not cover this coin, so they never hold its level back.
    if (pathname !== "/api/social/home/coins") return Response.json({ error: { code: "not_found", message: "no such coin" } }, { status: 404 });
    assert.deepEqual(searchParams.getAll("presale"), [sale.presale_id]);
    return answer.promise;
  });
  const read = (detail: Partial<typeof sale>) => Response.json({
    coins: [{ ...sale, ...detail }], missing: [], clock_ms: at, window: "24h", as_of: { checkpoint: 1, timestamp_ms: at, lag_ms: 0 },
  });
  const coin = { ...priced, address: sale.coin_type, holders: 40, stats: { top10: { text: "8.3%", value: 830, say: "Top 10" } } };
  type Live = Parameters<typeof PreviewRisk>[0]["live"];
  const show = (open: boolean, live?: Live, shownRow: Parameters<typeof PreviewRisk>[0]["row"] = row) => act(async () => root.render(withQueryClient(client, open && <PreviewRisk coin={coin} row={shownRow} live={live} />)));
  const pass = (ms: number) => act(async () => t.mock.timers.tick(ms));
  const coinReads = () => asked.filter((path) => path === "/api/social/home/coins").length;
  const shown = () => container.querySelector("[data-level]")?.getAttribute("data-level");
  /** Runs the reads already answered until the preview has its grade. */
  const settle = async () => {
    for (let turn = 0; turn < 200 && shown() === "pending"; turn++) await act(async () => { t.mock.timers.tick(1); await new Promise(setImmediate); });
  };

  await show(true);
  await pass(199);
  await show(false);
  await pass(1_000);
  assert.deepEqual(asked, [], "a preview that closes at once asks for nothing");

  // The read is on its way: nothing is graded until it lands, and the pool it finds is thin.
  await show(true);
  await pass(200);
  assert.equal(coinReads(), 1);
  assert.equal(shown(), "pending");
  const thin = { chain: "sui" as const, pool_key: `bluefin:0x${"a".repeat(64)}`, usd: "913", reserves_as_of_ms: at };
  answer.resolve(read({ pool_liquidity: thin }));
  await settle();
  assert.equal(shown(), "High");

  // Opened again, it grades from the same read. A live count newer than a slow read's stands.
  await show(false);
  await show(true);
  await pass(200);
  await settle();
  assert.equal(coinReads(), 1);
  assert.equal(shown(), "High");
  await show(false);
  client.clear();
  answer = Promise.withResolvers<Response>();
  const live = { holders: 40, holdersAtMs: at + 2_000 };
  await show(true, live);
  await pass(200);
  answer.resolve(read({ holders: 1, holders_as_of_ms: at + 1_000 }));
  await settle();
  assert.equal(shown(), "Low");
  await show(true, { ...live, holdersAtMs: at });
  assert.equal(shown(), "Medium", "the read counted one holder after that frame");

  // A read that fails is never Low.
  await show(false);
  client.clear();
  answer = Promise.withResolvers<Response>();
  await show(true);
  await pass(200);
  answer.resolve(Response.json({}, { status: 404 }));
  await settle();
  assert.equal(shown(), "Unrated");

  // The sale page's own read answers, so an open page and the preview never ask twice.
  const cached = (detail: Partial<typeof sale>) => client.setQueryData(coinsByIdsQuery([sale.presale_id!], "24h", 100, "row").queryKey as readonly unknown[], { coins: [{ ...sale, ...detail }], as_of: { checkpoint: 1, timestamp_ms: at, lag_ms: 0 } });
  await show(false);
  const before = coinReads();
  cached({ pool_liquidity: thin });
  await show(true);
  await pass(200);
  await settle();
  assert.equal(coinReads(), before);
  assert.equal(shown(), "High");

  // A row that needs no read still heeds a newer one in the cache, and shows the holder count it grades.
  const whole = {
    ...row, dex_swaps: { scope: "cetus_bluefin" as const, count: 3, market_checkpoint: 1, to_ms: at },
    pool_key: thin.pool_key, pool_liquidity: { ...thin, usd: "7500", reserves_as_of_ms: at - 1_000 },
  };
  await show(false);
  await show(true, undefined, whole);
  await pass(200);
  await settle();
  assert.equal(shown(), "High", "the cached read saw the pool last");
  cached({ holders: 1, holders_as_of_ms: at + 1_000 });
  await pass(1);
  assert.equal(shown(), "Medium");
  assert.match(container.textContent!, /^Holders1(Largest holder[^R]+)?Risk/);
  assert.equal(coinReads(), before);

  // Closed and opened again before the first read lands: a late old answer never replaces the newer one.
  await show(false);
  client.clear();
  const [slow, quick] = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  answer = slow;
  await show(true);
  await pass(200);
  await show(false);
  answer = quick;
  await show(true);
  await pass(200);
  quick.resolve(read({ holders: 1, holders_as_of_ms: at + 2_000 }));
  slow.resolve(read({ holders: 40, holders_as_of_ms: at + 1_000 }));
  await settle();
  await pass(1_000);
  assert.equal(shown(), "Medium");

  // The coin graduates while a read of its curve still counts as fresh: one more read finds the pool.
  await show(false);
  cached({ lifecycle: "live", venue: "blast_curve" });
  answer = Promise.withResolvers<Response>();
  const asOf = coinReads();
  await show(true);
  await pass(200);
  assert.equal(shown(), "pending");
  answer.resolve(read({ pool_liquidity: thin }));
  await settle();
  assert.equal(shown(), "High");
  assert.equal(coinReads(), asOf + 1);

  // A refresh that fails leaves the cached read its warnings, never its Low.
  await show(false);
  client.clear();
  cached({ pool_liquidity: { ...thin, usd: "7500" } });
  answer = Promise.withResolvers<Response>();
  await pass(60_000);
  await show(true);
  await pass(200);
  answer.resolve(Response.json({}, { status: 503 }));
  await settle();
  assert.equal(shown(), "Unrated");

  // Nor does one that waits for a connection, once the wallet checks have answered.
  await show(false);
  cached({ pool_liquidity: { ...thin, usd: "7500" } });
  await pass(60_000);
  onlineManager.setOnline(false);
  await show(true);
  await pass(200);
  await settle();
  assert.equal(shown(), "Unrated");
  // With nothing read before either: a skeleton that waits for a connection would never end.
  await show(false);
  client.clear();
  await show(true);
  await pass(200);
  await settle();
  assert.equal(shown(), "Unrated");
  await show(false);
  onlineManager.setOnline(true);
  asked.length = 0;

  // The same when it graduates under an open preview.
  const curve = { lifecycle: "live" as const, progress_bps: 9_000, quote_remaining: "1" };
  await show(false);
  cached({ lifecycle: "live", venue: "blast_curve" });
  answer = Promise.withResolvers<Response>();
  await show(true, undefined, { ...row, lifecycle: "live", venue: "blast_curve", curve });
  await pass(200);
  await settle();
  assert.equal(coinReads(), 0, "a curve asks for no pool");
  await show(true);
  await pass(200);
  answer.resolve(read({ pool_liquidity: thin }));
  await settle();
  assert.equal(shown(), "High");
  assert.equal(coinReads(), 1);
});

test("a coin nobody traded for a day says its last trade first, wherever its volume would be", () => {
  const phone = { ...BOARD_NEW[0]!, age: "3d", holders: 40, holderChange: BUSY_HOLDER_CHANGE, change: null, activity: QUIET_ACTIVITY };
  const desktop = { ...priced, age: "3d", holders: 40, change: null, activity: QUIET_ACTIVITY };
  const drawn = (markup: string) => {
    const holder = document.createElement("div");
    holder.innerHTML = markup;
    return holder;
  };
  const parts = (markup: string) => [...drawn(markup).querySelectorAll("[data-part]")].map((node) => node.getAttribute("data-part")).filter((key) => key !== "lead" && key !== "trail");
  const buy = { quickBuy: null, onQuickBuy: () => {} };
  // The first part to go on a narrow line is the last, so the holders give way and the trade stays.
  assert.deepEqual(parts(renderToStaticMarkup(<DesktopCoinRow coin={desktop} lane="new" {...buy} />)), ["age", "volume", "holders"]);
  // A phone row shows it on the volume's turn.
  const turning = drawn(renderToStaticMarkup(<PhoneCoinRow coin={phone} lane="new" {...buy} />)).querySelector("[data-on]");
  assert.match(turning?.textContent ?? "", /^Buy \$12\.40 3d/);
  // A card's word names the side, so its figure is the size and the time.
  for (const markup of [renderToStaticMarkup(<PhoneCoinCard coin={phone} expanded {...buy} />), renderToStaticMarkup(<DesktopCoinCard coin={desktop} {...buy} />)]) {
    const text = drawn(markup).textContent ?? "";
    assert.match(text, /Last buy\s*\$12\.40 3d/);
    assert.doesNotMatch(text, /Vol 24h/);
  }
});
