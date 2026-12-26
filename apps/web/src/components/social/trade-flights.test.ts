import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, recordAnimations } from "../../../test/fixtures/social/test-dom.ts";
import { FeelScope, type FeelScopeHost } from "../blast-feel/feel-scope.ts";
import { showTrade } from "../blast-feel/trade-show.ts";
import { balancePlace, coinPlace, flyTrades, moneyOf } from "./trade-flights.ts";

const dom = installTestDom();
const motion = recordAnimations();

/** Draws a page. `at` is the left, top, width and height of an element; the last one drawn over a point is what one sees there. */
function draw(html: string): (id: string) => HTMLElement {
  document.body.innerHTML = html;
  const boxes = [...document.querySelectorAll<HTMLElement>("[data-at]")];
  const rectOf = (element: Element) => {
    const [x = 0, y = 0, width = 0, height = 0] = (element.getAttribute("data-at") ?? "").split(" ").map(Number);
    return new dom.window.DOMRect(x, y, width, height);
  };
  for (const box of boxes) box.getBoundingClientRect = () => rectOf(box);
  document.elementFromPoint = (x, y) => boxes.findLast((box) => {
    const { left, right, top, bottom } = rectOf(box);
    return x >= left && x < right && y >= top && y < bottom;
  }) ?? null;
  return (id) => document.getElementById(id)!;
}

const PAGE = `
  <header><span data-balance="" data-at="900 0 200 40"><i data-balance="SUI" data-at="900 0 100 40"></i></span></header>
  <ul>
    <li id="cat" data-trade-coin="0x1::cat::CAT" data-at="0 100 400 60"><i data-buy-mode-face=""><b class="k-tile" data-at="180 110 40 40"></b></i><span class="k-tile" data-at="10 110 40 40"></span></li>
    <li id="dog" data-trade-coin="0x1::dog::DOG" data-at="0 160 400 60"></li>
  </ul>
  <div id="bar" data-at="0 800 1100 60"><i data-balance="SUI" data-at="200 810 100 40"></i></div>`;
const [CAT, DOG] = ["0x1::cat::CAT", "0x1::dog::DOG"];

test("the money goes to the coin of the trade, on its own picture, while it can be seen", () => {
  draw(PAGE);
  assert.deepEqual(coinPlace(CAT)?.(), { x: 30, y: 130 }, "not the picture in the words over it");
  assert.deepEqual(coinPlace(DOG)?.(), { x: 200, y: 190 }, "one without a picture takes it itself");
  assert.equal(coinPlace("0x1::cow::COW"), null, "a coin that is not here never borrows one from the page");

  const place = coinPlace(CAT)!;
  draw(`${PAGE}<dialog data-at="0 0 1100 900"></dialog>`);
  assert.equal(coinPlace(CAT)?.(), null, "a dialog lies over it");
  assert.equal(place(), null, "the one it began on is gone");
  draw(`${PAGE}<dialog data-at="0 0 1100 900"><p data-trade-coin="${CAT}" data-at="500 400 80 80"></p></dialog>`);
  assert.deepEqual(coinPlace(CAT)?.(), { x: 540, y: 440 }, "the dialog's own, before the page's");
});

test("the balance is the one drawn last that can be seen, and the whole pill where a coin has none of its own", () => {
  draw(PAGE);
  assert.deepEqual(balancePlace("SUI")(), { x: 250, y: 830 }, "the bar's, before the header's");
  document.getElementById("bar")!.remove();
  draw(document.body.innerHTML);
  assert.deepEqual(balancePlace("SUI")(), { x: 950, y: 20 });
  assert.deepEqual(balancePlace("USDC")(), { x: 1000, y: 20 });
  draw("<p></p>");
  assert.equal(balancePlace("SUI")(), null);
});

test("more money shows more coins, up to four", () => {
  const buy = (amount: string, routed = false) => moneyOf({ side: "buy", amount, routed });
  assert.deepEqual(["0.01\u00a0SUI", "0.5\u00a0SUI", "2\u00a0SUI", "25 USDC", "1,250 USDC"].map((amount) => buy(amount)), [
    { coin: "SUI", pieces: 1 }, { coin: "SUI", pieces: 1 }, { coin: "SUI", pieces: 2 }, { coin: "USDC", pieces: 3 }, { coin: "USDC", pieces: 4 },
  ]);
  assert.equal(buy("5 CAT"), null);
  assert.equal(buy("2 SUI", true), null, "paid with other coins than it says");
  const sell = (amount: string, into = "SUI") => moneyOf({ side: "sell", amount, into });
  assert.deepEqual(["25%", "50%", "100%"].map((amount) => sell(amount)?.pieces), [2, 3, 5]);
  assert.equal(sell("25%", "CAT"), null);
});

test("every trade that begins flies to its own coin, whatever was pressed since", async (t) => {
  draw(PAGE);
  const scope = new FeelScope(dom.window as unknown as FeelScopeHost);
  const stop = flyTrades(() => scope);
  t.after(() => { stop(); scope.stop(); });
  const flights = () => document.querySelectorAll("[data-money-flight]").length;
  const shown = async (count: number) => {
    for (let round = 0; flights() < count && round < 40; round += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    return flights();
  };
  const trade = (coin: string) => showTrade({ side: "buy", coin, symbol: coin, wallet: "0xme", amount: "2\u00a0SUI" });

  const left = trade(CAT);
  scope.releaseNodes();
  assert.equal(await shown(1), 0, "the page was left while the code loaded");

  const dog = trade(DOG);
  assert.equal(await shown(1), 1);
  assert.match(String(motion.all[0]!.keyframes[0]!.transform), /^translate\(50px, 640px\)/, "from the bar's balance, seen from the coin");

  const again = trade(DOG);
  assert.equal(await shown(2), 2, "a second buy of a coin has its own money");
  dog("confirmed");
  assert.equal(await shown(3), 2, "and the end of the first sends none");

  stop();
  const late = trade(CAT);
  assert.equal(await shown(3), 2, "nothing listens any more");
  for (const end of [left, dog, again, late]) end("unknown");
});

test("a coin that is on the page twice keeps its waiting money at the first place while the second shows its own", async (t) => {
  const TWICE = `<ul><li id="row" data-trade-coin="${CAT}" data-at="0 100 400 60"></li><li id="strip" data-trade-coin="${CAT}" data-at="500 40 200 40"></li></ul>
    <i data-balance="SUI" data-at="200 810 100 40"></i>`;
  const page = draw(TWICE);
  const scope = new FeelScope(dom.window as unknown as FeelScopeHost);
  const stop = flyTrades(() => scope);
  t.after(() => { stop(); scope.stop(); });
  const rest = () => new Promise((resolve) => setTimeout(resolve, 20));
  const buyAt = async (id: string) => {
    for (const each of ["row", "strip"]) page(each).matches = ((selector: string) => selector === ":hover" && each === id) as Element["matches"];
    const end = showTrade({ side: "buy", coin: CAT, symbol: "CAT", wallet: "0xme", amount: "2\u00a0SUI" });
    await rest();
    motion.finishAll();
    await rest();
    return end;
  };
  const ends = [await buyAt("row"), await buyAt("strip"), await buyAt("strip")];
  const inSight = [...document.querySelectorAll<HTMLElement>("[data-money-flight]:not([hidden])")].map(({ style }) => style.transform);
  assert.deepEqual(inSight, ["translate(200px, 130px)", "translate(600px, 60px)"]);
  for (const end of ends) end("unknown");
});

test("a trade confirmed in a hidden tab is not celebrated later, and nothing of it stays", async (t) => {
  draw(PAGE);
  const scope = new FeelScope(dom.window as unknown as FeelScopeHost);
  const stop = flyTrades(() => scope);
  t.after(() => { stop(); scope.stop(); });
  const rest = () => new Promise((resolve) => setTimeout(resolve, 20));
  const before = motion.all.length;

  const end = showTrade({ side: "buy", coin: CAT, symbol: "CAT", wallet: "0xme", amount: "2 SUI" });
  // Confirmed while the drawing code still loads.
  Object.defineProperty(document, "hidden", { value: true, configurable: true });
  end("confirmed");
  await Promise.resolve();
  await Promise.resolve();
  Reflect.deleteProperty(document, "hidden");
  await rest();
  motion.finishAll();
  await rest();
  assert.equal(motion.all.length - before, 2, "the money came, and that was all");
  assert.equal(scope.active().nodes, 0);

  t.mock.method(dom.window.HTMLElement.prototype, "animate", () => { throw new Error("broken"); });
  showTrade({ side: "buy", coin: DOG, symbol: "DOG", wallet: "0xme", amount: "2 SUI" })("confirmed");
  await rest();
  assert.equal(scope.active().nodes, 0, "a picture show that breaks leaves nothing either");
});
