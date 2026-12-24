import assert from "node:assert/strict";
import test from "node:test";

import type { BoardHand, BoardSide } from "#web/components/blast-ui/blocks/home/board/BoardView.tsx";
import { BUY_MODE_COIN, type BuyModeCoin, type BuyModeFaceHandle, type BuyModeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { FEEL_HOLD_ARM_MS, FEEL_HOLD_STEP_MS } from "#web/components/blast-feel/feel-hold.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { BuyModePress, faceIn, SCROLL_MS, SETTLE_MS, UNREAD_STEP_MS } from "../buy-mode/buy-mode-press.ts";
import { BoardHandEvents, REST_MS } from "./board-hand.ts";

const { document, window } = installTestDom();

type Fields = Record<string, unknown>;
const FRAME_MS = 16;
const SOLD_OUT = "You hold no cat";
const FINGER = { pointerType: "touch", button: 0, buttons: 1 };

/** Two coins on the board, the real press behind the hand, and a clock that moves only when told. */
function board({ hand = "finger", side = "buy", held = true }: Partial<{ hand: BoardHand; side: BoardSide; held: boolean }> = {}) {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock = {
    setTimeout(run: () => void, ms: number) { timers.set(++id, { at: now + ms, run }); return id; },
    clearTimeout(timer: number) { timers.delete(timer); },
    setInterval: () => 0, clearInterval() {}, cancelAnimationFrame() {},
    requestAnimationFrame: (run: (time: number) => void) => clock.setTimeout(() => run(now), FRAME_MS),
  };
  const wait = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = [...timers].filter(([, { at }]) => at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = until;
  };

  const state = { hand, side, held, under: null as Element | null };
  const sent: string[] = [];
  const said: string[] = [];
  const faces = new Map<Element, BuyModeFaceHandle>();
  document.body.replaceChildren();
  const add = (key: string) => {
    const element = document.createElement("div");
    element.setAttribute(BUY_MODE_COIN, "");
    element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 90, bottom: 90 }) as DOMRect;
    document.body.append(element);
    const coin = (): BuyModeCoin => ({
      key, coinType: key, symbol: key, href: `/coin/${key}`, held: state.held, readAt: 0, wallet: "0xme", terms: "0xme", setting: { buy: "1 SUI", sell: "SUI" },
      buy: { steps: [1, 2, 3, 4].map((by) => `Buy ${by} SUI`), covered: 4, send: (step) => sent.push(`${key} buy ${step + 1}`) },
      sell: { steps: ["Sell 25%", "Sell 50%", "Sell 75%", "Sell 100%"], covered: 4, blocked: state.held ? undefined : SOLD_OUT, send: (step) => sent.push(`${key} sell ${25 * (step + 1)}%`) },
    });
    const show = (view: BuyModeView) => { if (view) said.push("note" in view ? view.note : view.text); };
    faces.set(element, { coin, box: () => ({ left: 0, top: 0 }), setAt: () => 0, show });
    return element;
  };
  const cat = add("cat");
  const dog = add("dog");

  const fire = (target: EventTarget, type: string, fields: Fields = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    const all: Fields = { pointerId: 1, isPrimary: true, clientX: 40, clientY: 40, detail: 1, timeStamp: now, ...fields };
    for (const [field, value] of Object.entries(all)) Object.defineProperty(event, field, { value });
    target.dispatchEvent(event as unknown as Event);
    return event;
  };
  const scope = new FeelScope(clock);
  const events = new BoardHandEvents({
    scope, events: window as unknown as Window, now: () => now,
    hand: () => state.hand, side: () => state.side, onHand: (next) => { state.hand = next; },
    faceOf: (target) => faceIn(faces, target),
    under: () => state.under,
  });
  // As the board starts it: the press hears the window through the hand.
  const press = new BuyModePress({ scope, events, clicks: document, faces, mac: false, taken: () => false, focused: () => true, now: () => now, tell: () => {}, aim: () => {}, leave: () => {} });
  wait(SETTLE_MS);
  return {
    cat, dog, fire, press, said, sent, state, wait,
    down: (at: Element, more: Fields = {}) => fire(at, "pointerdown", { ...FINGER, ...more }),
    move: (at: Element, more: Fields = {}) => fire(at, "pointermove", { ...FINGER, ...more }),
    /** The finger lifts, by default from the square it came down on. A phone names that one either way. */
    up: (at: Element, more: Fields = {}, under: Element | null = at) => {
      state.under = under;
      return fire(at, "pointerup", { ...FINGER, buttons: 0, ...more });
    },
  };
}

test("a tap trades the side of the switch once, when the finger lifts, and the click a phone adds trades nothing", () => {
  for (const [side, trade, ms] of [["buy", "cat buy 1", 60], ["sell", "cat sell 25%", 60], ["buy", "cat buy 1", REST_MS + 60]] as const) {
    const { cat, down, up, fire, sent, wait } = board({ side });
    down(cat);
    wait(ms);
    assert.deepEqual(sent, [], "nothing goes while the finger is down");
    up(cat);
    for (const detail of [1, 0]) fire(cat, "click", { pointerType: "touch", detail });
    wait(2_000);
    assert.deepEqual(sent, [trade]);
  }
});

test("a finger that stays climbs, whatever menu the phone opens under it, and trades the amount on the square when it lifts", () => {
  const { cat, down, up, fire, said, sent, wait } = board();
  down(cat);
  wait(500);
  assert.equal(fire(cat, "contextmenu", { pointerType: "touch", button: 0, buttons: 1 }).defaultPrevented, true);
  wait(REST_MS + FEEL_HOLD_ARM_MS + 2 * FEEL_HOLD_STEP_MS + 2 * FRAME_MS + UNREAD_STEP_MS - 500);
  assert.equal(said.at(-1), "Buy 3 SUI");
  up(cat);
  assert.deepEqual(sent, ["cat buy 3"]);
});

test("whatever a finger does besides a still tap trades nothing", () => {
  type Board = ReturnType<typeof board>;
  const ways: Readonly<Record<string, (page: Board) => void>> = {
    "a slow swipe that comes back": ({ cat, down, move, up, wait }) => { down(cat); wait(REST_MS + 50); move(cat, { clientY: 25 }); wait(300); move(cat); up(cat); },
    "a swipe that only its end tells": ({ cat, down, up, wait }) => { down(cat); wait(200); up(cat, { clientY: 20 }); },
    "a flick": ({ cat, down, up, wait }) => { down(cat); wait(30); up(cat, { clientY: 33 }); },
    "the browser scrolls": ({ cat, down, fire, wait }) => { down(cat); wait(REST_MS + 20); fire(cat, "pointercancel", FINGER); },
    "a second finger": ({ cat, dog, down, up, wait }) => { down(cat); wait(50); down(dog, { pointerId: 2, isPrimary: false }); up(dog, { pointerId: 2, isPrimary: false }); up(cat); },
    "a tap right after the board slid": ({ cat, down, up, fire, wait }) => { fire(document, "scroll"); wait(150); down(cat); wait(50); up(cat); },
    "a tap that ends on the coin beside it": ({ cat, dog, down, up, wait }) => { down(cat); wait(60); up(cat, { clientX: 44 }, dog); },
    "a hold that ends on the coin beside it": ({ cat, dog, down, up, wait }) => { down(cat); wait(3_000); up(cat, { clientX: 48 }, dog); },
    "a square that slides away under a still finger": ({ cat, down, up, wait }) => { down(cat); wait(300); up(cat, {}, null); },
  };
  for (const [name, way] of Object.entries(ways)) {
    for (const side of ["buy", "sell"] as const) {
      const page = board({ side });
      way(page);
      page.wait(3_000);
      assert.deepEqual(page.sent, [], `${name}, ${side}`);
    }
  }
});

test("a finger that stops a gliding board trades nothing and says nothing", () => {
  const { cat, down, up, fire, said, sent, wait } = board();
  fire(document, "scroll");
  wait(60);
  down(cat);
  wait(SCROLL_MS + 100);
  up(cat);
  assert.deepEqual([sent, said], [[], []]);
});

test("after a swipe the next tap trades again", () => {
  const { cat, dog, down, up, sent, wait } = board();
  down(cat);
  wait(30);
  up(cat, { clientY: 10 });
  wait(SETTLE_MS);
  down(dog);
  wait(70);
  up(dog);
  assert.deepEqual(sent, ["dog buy 1"]);
});

test("a coin you do not hold is silent under a swipe, and says why on a tap", () => {
  const { cat, down, move, up, said, sent, wait } = board({ side: "sell", held: false });
  down(cat);
  wait(REST_MS + 100);
  move(cat, { clientY: 10 });
  up(cat, { clientY: 0 });
  assert.deepEqual(said, []);
  down(cat);
  wait(70);
  up(cat);
  assert.deepEqual(said, [SOLD_OUT]);
  assert.deepEqual(sent, []);
});

test("the first press of the other hand only changes the board; a mouse then has a button for each side", () => {
  const { cat, down, up, fire, sent, state, wait } = board({ hand: "mouse" });
  down(cat);
  wait(70);
  up(cat);
  assert.deepEqual([state.hand, sent], ["finger", []]);
  wait(SETTLE_MS);
  const click = (button: number) => {
    fire(cat, "pointerdown", { pointerType: "mouse", button, buttons: button === 0 ? 1 : 2 });
    fire(cat, "pointerup", { pointerType: "mouse", button, buttons: 0 });
    wait(3_000);
  };
  click(0);
  assert.deepEqual([state.hand, sent], ["mouse", []]);
  click(0);
  click(2);
  assert.deepEqual(sent, ["cat buy 1", "cat sell 25%"]);
});
