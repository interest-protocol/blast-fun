import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";

import { installTestDom, testEvent } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopCoinCard } = await import("./blocks/home/desktop/DesktopCoinCard.tsx");
const { DesktopCoinRow } = await import("./blocks/home/desktop/DesktopCoinRow.tsx");
const { DesktopTrending } = await import("./blocks/home/desktop/DesktopTrending.tsx");
const { NEW_GRID } = await import("./blocks/home/desktop/example-coins.ts");
const { BOARD_TRENDING } = await import("./blocks/home/desktop/example-trending-data.ts");
const { ROW_CONTROL, watchRightClickBuy } = await import("./right-click-buy.ts");

const coin = NEW_GRID.find((entry) => entry.links.x)!;
const trending = BOARD_TRENDING[0]!;
const quickBuy = { amount: "2", coin: "SUI", enough: true, signs: true } as const;
const bought: string[] = [];
const onQuickBuy = (picked: { key: string }, dialog: boolean) => { bought.push(dialog ? `${picked.key} dialog` : picked.key); };

const container = document.createElement("div");
document.body.append(container);
const root = createRoot(container);
const draw = (busy = false, amount = "2") => act(async () => root.render(<>
  <DesktopCoinRow busy={busy} coin={coin} lane="new" onQuickBuy={onQuickBuy} quickBuy={{ ...quickBuy, amount }} />
  <ul><DesktopCoinCard busy={busy} coin={coin} onQuickBuy={onQuickBuy} quickBuy={quickBuy} /></ul>
  <DesktopTrending label="Trending" liquidity onQuickBuy={onQuickBuy} onSort={() => {}} other="24h" sort={null} sortable={new Set()} timeframe="1h"
    rows={[{ ...trending, busy, quickBuy }]} />
  <DesktopCoinRow coin={{ ...coin, key: "pay-coin" }} lane="graduated" onQuickBuy={onQuickBuy} quickBuy={null} />
</>));
after(() => act(async () => root.unmount()));

/** A mouse right-click as a browser sends it; true when the browser's own menu opens. */
function rightClick(target: Element, { menu = target, down = {}, up = {} }: { menu?: Element; down?: object; up?: object } = {}): boolean {
  let menuOpens = true;
  act(() => {
    target.dispatchEvent(testEvent("pointerdown", { button: 2, pointerType: "mouse", ...down }));
    menuOpens = menu.dispatchEvent(testEvent("contextmenu", { button: 2, ...up }));
  });
  return menuOpens;
}
const coinLinks = () => [...container.querySelectorAll("[data-coin-link]")];

test("a right-click on a coin presses that row's own ⚡ in every list, and only while the switch is on", async () => {
  await draw();
  const [row, card, line, noBolt] = coinLinks();
  const all = [row!, card!, line!];
  assert.deepEqual(all.map((link) => rightClick(link)), [true, true, true], "off: the browser's menu");
  assert.deepEqual(bought, []);

  const stop = watchRightClickBuy(document);
  assert.deepEqual(all.map((link) => rightClick(link)), [false, false, false]);
  assert.deepEqual(bought.splice(0), [coin.key, coin.key, trending.coin.key], "one buy each, never the dialog");
  assert.equal(rightClick(row!, { down: { button: 0, ctrlKey: true }, up: { button: 0, ctrlKey: true } }), false, "a Mac's Control-click");
  assert.deepEqual(bought.splice(0), [coin.key]);

  assert.equal(rightClick(noBolt!), true, "no ⚡, no buy");
  await draw(true);
  assert.deepEqual(coinLinks().slice(0, 3).map((link) => rightClick(link)), [false, false, false]);
  assert.deepEqual(bought, [], "a coin already buying does nothing");
  coinLinks()[0]!.dispatchEvent(testEvent("pointerdown", { button: 2, pointerType: "mouse" }));
  await draw();
  assert.equal(coinLinks()[0]!.dispatchEvent(testEvent("contextmenu", { button: 2 })), false);
  assert.deepEqual(bought, [], "a press begun before that buy ended does not send another");
  coinLinks()[0]!.dispatchEvent(testEvent("pointerdown", { button: 2, pointerType: "mouse" }));
  await draw(false, "200");
  coinLinks()[0]!.dispatchEvent(testEvent("contextmenu", { button: 2 }));
  assert.deepEqual(bought, [], "nor does one whose amount changed under it");

  await draw();
  stop();
  assert.equal(rightClick(coinLinks()[0]!), true);
  assert.deepEqual(bought, [], "turned off again");
});

test("links, buttons, Shift, touch, the menu key and a row that moved keep the browser's menu and never buy", async () => {
  await draw();
  const stop = watchRightClickBuy(document);
  const [row, card] = coinLinks();
  const inside = [...container.querySelectorAll(":is(.k-qb, .gc, .tr-r) :is(a, button):not([data-coin-link])")];
  assert.ok(inside.length > 5, "copy, X, verified and the ⚡ itself");
  for (const control of inside) assert.equal(rightClick(control), true, control.outerHTML.slice(0, 120));
  for (const corner of container.querySelectorAll("[data-trade-buttons]")) assert.equal(rightClick(corner), true, "where a fading Sell lets the mouse through");
  assert.equal(rightClick(row!, { up: { shiftKey: true } }), true, "Shift");
  assert.equal(rightClick(row!, { down: { button: 0, pointerType: "touch" } }), true, "a long press");
  assert.equal(rightClick(row!, { down: { button: 0 } }), true, "the menu key after a left click");
  assert.equal(rightClick(row!, { menu: card! }), true, "the list moved between press and release");
  row!.dispatchEvent(testEvent("pointerdown", { button: 2, pointerType: "mouse" }));
  document.dispatchEvent(testEvent("keydown", { key: "ContextMenu" }));
  assert.equal(row!.dispatchEvent(testEvent("contextmenu")), true, "the menu key after a right click");
  document.dispatchEvent(testEvent("wheel", { timeStamp: 1_000 }));
  assert.equal(rightClick(row!, { up: { timeStamp: 1_200 } }), false, "while the list turns: no menu");
  assert.deepEqual(bought, [], "and no buy in any of them");
  stop();
});

test("the bolt cursor covers the same part of a coin as the press", () => {
  const css = readFileSync(new URL("cursors.css", import.meta.url), "utf8");
  assert.ok(css.includes(`:not(:is(${ROW_CONTROL}), :is(${ROW_CONTROL}) *)`));
});
