import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { BoardCoin } from "#web/components/blast-ui/blocks/home/board/BoardSquare.tsx";
import type { BuyModeSide } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useLayoutEffect, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ownTrades, showTrade } = await import("#web/components/blast-feel/trade-show.ts");
const { BoardSquare } = await import("#web/components/blast-ui/blocks/home/board/BoardSquare.tsx");
const { BuyModeFaces } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts");
const { buyModeCoin } = await import("../buy-mode/buy-mode-coin.ts");
const { SETTLE_MS } = await import("../buy-mode/buy-mode-press.ts");
const { FIRST_SALE, useBoardPress } = await import("./use-board-press.ts");

type Press = ReturnType<typeof useBoardPress>;
const COIN: BoardCoin = { symbol: "CAT", address: "0xa::cat::CAT", logo: null, stage: "new", progress: 20, cap: "$3K", change: null, own: null };

/** One square on an open board, under a finger that buys, and a clock that moves only when told. */
async function board(t: TestContext) {
  let now = 0;
  let hidden = false;
  t.mock.method(performance, "now", () => now);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  const sent: string[] = [];
  let left = 0;
  let press!: Press;
  const keep = (next: Press) => { press = next; };
  const side = (word: string): BuyModeSide => ({ steps: [`${word} 1`, `${word} 2`], covered: 2, send: (step) => { sent.push(`${word} ${step + 1}`); } });
  const trades = { key: "cat", coinType: "cat", symbol: "CAT", held: true, readAt: 0, href: "/coin/cat", wallet: "0xme", terms: "", setting: { buy: "", sell: "" }, buy: side("Buy"), sell: side("Sell") };
  function Board({ on }: Readonly<{ on: boolean }>) {
    const popup = useRef<HTMLDivElement>(null);
    const next = useBoardPress(popup, on, { hand: "finger", side: "buy", onHand: () => {}, leave: () => { left += 1; } });
    useLayoutEffect(() => keep(next));
    return <div aria-label="Board" data-open="" ref={popup} role="dialog">
      <input />
      <BuyModeFaces value={next.register}><BoardSquare coin={COIN} h={100} trades={trades} w={100} /></BuyModeFaces>
    </div>;
  }
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  const draw = (on: boolean) => act(async () => root.render(<Board on={on} />));
  await draw(true);

  const fire = (target: EventTarget, type: string, fields: Record<string, unknown> = {}) => act(async () => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    const all = { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 5, clientY: 5, button: 0, buttons: 0, repeat: false, timeStamp: now, ...fields };
    for (const [field, value] of Object.entries(all)) Object.defineProperty(event, field, { value });
    target.dispatchEvent(event as unknown as Event);
  });
  const square = () => page.querySelector("[data-buy-mode-coin]")!;
  document.elementFromPoint = square;
  return {
    draw, fire, page, sent, square,
    left: () => left,
    news: () => press.news.getState()?.view ?? null,
    wait: (ms: number) => { now += ms; },
    down: () => fire(square(), "pointerdown", { buttons: 1 }),
    up: () => fire(square(), "pointerup"),
    tap: async () => { await fire(square(), "pointerdown", { buttons: 1 }); now += 60; await fire(square(), "pointerup"); },
    key: (key: string, target: EventTarget = page.querySelector("[role=dialog]")!) => fire(target, "keydown", { key }),
    look: (away: boolean) => { hidden = away; return fire(document, "visibilitychange"); },
    /** The words are gone, and a frame without them was on screen. */
    quiet: async () => {
      await waitFor(() => press.news.getState() === null, "the words to go");
      await act(() => new Promise<void>((seen) => { window.requestAnimationFrame(() => window.requestAnimationFrame(() => seen())); }));
    },
  };
}

test("a square trades only after it stood still, and says so in a finger's words", async (t) => {
  const { news, quiet, sent, tap, wait } = await board(t);
  await tap();
  assert.deepEqual([news(), sent], [{ note: "Tap again" }, []]);
  wait(10_000);
  await quiet();
  await tap();
  assert.deepEqual(sent, ["Buy 1"]);
});

test("while your trade is on its way its square takes no second one, and a tap on why it failed only takes the words away", async (t) => {
  t.after(() => ownTrades.setState(new Map(), true));
  const { news, quiet, sent, square, tap, wait } = await board(t);
  const said = () => square().querySelector("[data-is]")?.textContent;
  let end!: ReturnType<typeof showTrade>;
  await act(async () => { end = showTrade({ side: "buy", coin: "cat", symbol: "CAT", wallet: "0xme", amount: "1 SUI" }); });
  await quiet();
  wait(SETTLE_MS);
  await tap();
  assert.deepEqual(news(), { note: "Already buying, one tap is enough" });
  await act(async () => end("failed", "The price moved. Nothing was bought."));
  await quiet();
  assert.match(said()!, /The price moved/);
  wait(SETTLE_MS);
  await tap();
  assert.deepEqual([said(), sent], [undefined, []]);
  await tap();
  assert.deepEqual([news(), sent], [{ note: "Tap again" }, []], "the square only just changed");
  wait(10_000);
  await quiet();
  await tap();
  assert.deepEqual(sent, ["Buy 1"]);
});

test("a page in the background and a board that closes trade nothing; back on screen the squares rest first", async (t) => {
  const { draw, look, sent, tap, wait } = await board(t);
  wait(SETTLE_MS);
  await look(true);
  await tap();
  assert.deepEqual(sent, []);
  await look(false);
  await tap();
  assert.deepEqual(sent, [], "it only just came back");
  await draw(false);
  wait(10_000);
  await tap();
  assert.deepEqual(sent, []);
});

test("the key and Escape leave the board, but not from a field or under a menu", async (t) => {
  const { key, left, page } = await board(t);
  await key("*");
  await key("Escape");
  assert.equal(left(), 2);
  await key("*", page.querySelector("input")!);
  const menu = document.body.appendChild(document.createElement("div"));
  menu.setAttribute("role", "menu");
  menu.setAttribute("data-open", "");
  await key("*");
  await key("Escape");
  assert.equal(left(), 2);
});

test("while a trade is held, a key only calls it off", async (t) => {
  for (const key of ["*", "Escape"]) {
    const page = await board(t);
    page.wait(SETTLE_MS);
    await page.down();
    await waitFor(() => { const view = page.news(); return view !== null && "side" in view; }, "the square to show the trade");
    await page.key(key);
    await page.up();
    assert.deepEqual([page.left(), page.sent], [0, []], key);
  }
});

test("the top line names what a first press really sells", () => {
  const { sell } = buyModeCoin({
    key: "cat", coinType: "cat", symbol: "CAT", href: "/coin/cat", wallet: "0xme", quick: { amount: "1", pay: "sui", slippageBps: 100 }, nowMs: 0, trading: true, balances: null, buying: false,
    row: { presale_id: null, launch_id: "0x1", lifecycle: "live", tradable: true, curve: { lifecycle: "live" }, activity: {}, quote: {} } as unknown as Parameters<typeof buyModeCoin>[0]["row"],
    sell: { held: true, onSell: () => {} }, tap: () => {},
  });
  assert.equal(sell.steps[0], `Sell ${FIRST_SALE}`);
});
