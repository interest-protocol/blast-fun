import assert from "node:assert/strict";
import test from "node:test";

import type { BuyModeCoin, BuyModeFaceHandle, BuyModeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { FEEL_HOLD_ARM_MS, FEEL_HOLD_STEP_MS } from "#web/components/blast-feel/feel-hold.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { BuyModePress, CHANGED, CLICK_AGAIN, DOUBLE_CLICK_MS, faceIn, LEAVE_FIRST, MOUSE_ONLY, NOT_ENOUGH, NOTHING_SENT, SETTLE_MS, UNREAD_STEP_MS } from "./buy-mode-press.ts";

const { document, window } = installTestDom();

type Fields = Record<string, unknown>;

/** Two coins on a page, a mouse, and a clock that moves only when told. */
function home(change: Partial<{ covered: number | null; sellBlocked: string }> = {}) {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock = {
    setTimeout(run: () => void, ms: number) { timers.set(++id, { at: now + ms, run }); return id; },
    clearTimeout(timer: number) { timers.delete(timer); },
    setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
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

  const sent: string[] = [];
  const state = { taken: false, focused: true, left: 0, amount: 2, covered: 4 as number | null, buyBlocked: undefined as string | undefined, ...change };
  const faces = new Map<Element, BuyModeFaceHandle>();
  const page = document.createElement("main");
  document.body.replaceChildren(page);
  const coin = (key: string, left: number) => {
    const element = document.createElement("span");
    const box = { left, top: 0, right: left + 30, bottom: 30 };
    element.getBoundingClientRect = () => box as DOMRect;
    element.setAttribute("data-buy-mode-face", "");
    page.append(element);
    const shown: BuyModeView[] = [];
    const now: () => BuyModeCoin = () => ({
      key, symbol: key,
      buy: { steps: [1, 2, 3, 4].map((by) => `Buy ${state.amount * by} SUI`), covered: state.covered, blocked: state.buyBlocked, send: (step) => sent.push(`${key} buy ${state.amount * (step + 1)}`) },
      sell: { steps: ["Sell 25%", "Sell 50%", "Sell 75%", "Sell 100%"], covered: 4, blocked: state.sellBlocked, send: (step) => sent.push(`${key} sell ${25 * (step + 1)}%`) },
    });
    faces.set(element, { coin: now, show: (view) => shown.push(view) });
    const last = () => shown.at(-1) ?? null;
    return {
      element, box,
      says: () => { const view = last(); return view && ("note" in view ? view.note : view.text); },
    };
  };
  const cat = coin("cat", 0);
  const dog = coin("dog", 30);

  const fire = (target: EventTarget, type: string, fields: Fields = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 10, button: 0, buttons: 0, ...fields });
    target.dispatchEvent(event as unknown as Event);
    return event;
  };
  const scope = new FeelScope(clock);
  const press = new BuyModePress({
    scope, events: window as unknown as Window, clicks: document,
    faceOf: (node) => faceIn(faces, node), taken: () => state.taken, focused: () => state.focused,
    now: () => now, leave: () => { state.left += 1; },
  });
  const left = { button: 0, buttons: 1 };
  const right = { button: 2, buttons: 2 };
  const point = (at: Element, x = 10) => { fire(at, "pointerover", { clientX: x }); fire(at, "pointermove", { clientX: x }); };
  // The mouse arrives on the first coin after the mode turned on, and rests.
  fire(page, "pointermove", { clientX: 1 });
  point(cat.element);
  wait(SETTLE_MS);
  return {
    cat, dog, page, press, scope, sent, state, wait, fire, point, left, right,
    down: (at: Element, button: Fields, more: Fields = {}) => fire(at, "pointerdown", { ...button, ...more }),
    up: (at: Element, button: Fields, more: Fields = {}) => fire(at, "pointerup", { ...button, buttons: 0, ...more }),
    key: (key: string, more: Fields = {}) => fire(document.body, "keydown", { key, repeat: false, ...more }),
  };
}

test("a click buys the preset, a right click sells a quarter, and each goes at the release", () => {
  const { cat, down, up, left, right, sent, wait } = home();
  down(cat.element, left);
  assert.equal(cat.says(), "Buy 2 SUI");
  assert.deepEqual(sent, []);
  up(cat.element, left);
  assert.deepEqual(sent, ["cat buy 2"]);
  wait(DOUBLE_CLICK_MS);
  down(cat.element, right);
  assert.equal(cat.says(), "Sell 25%");
  up(cat.element, right);
  assert.deepEqual(sent, ["cat buy 2", "cat sell 25%"]);
});

test("a hold climbs one step at a time and sends the step on the coin", () => {
  for (const [button, words, trade] of [["left", "Buy 6 SUI", "cat buy 6"], ["right", "Sell 75%", "cat sell 75%"]] as const) {
    const page = home();
    page.down(page.cat.element, page[button]);
    page.wait(FEEL_HOLD_ARM_MS + 2 * FEEL_HOLD_STEP_MS + UNREAD_STEP_MS);
    assert.equal(page.cat.says(), words);
    page.up(page.cat.element, page[button]);
    assert.deepEqual(page.sent, [trade]);
  }
});

test("a step that only just appeared is not sent; the one the trader read is", () => {
  const { cat, down, up, left, sent, wait } = home();
  down(cat.element, left);
  wait(FEEL_HOLD_ARM_MS + FEEL_HOLD_STEP_MS + UNREAD_STEP_MS - 1);
  assert.equal(cat.says(), "Buy 4 SUI");
  up(cat.element, left);
  assert.deepEqual(sent, ["cat buy 2"]);
  assert.equal(cat.says(), "Buy 2 SUI");
});

test("a buy never climbs past the wallet, and waits on the first step while the balance is unread", () => {
  for (const [covered, words] of [[2, "Buy 4 SUI"], [null, "Buy 2 SUI"]] as const) {
    const { cat, down, up, left, sent, wait } = home({ covered });
    down(cat.element, left);
    wait(FEEL_HOLD_ARM_MS + 5 * FEEL_HOLD_STEP_MS + UNREAD_STEP_MS);
    assert.equal(cat.says(), words);
    up(cat.element, left);
    assert.deepEqual(sent, [`cat ${words.replace("Buy", "buy").replace(" SUI", "")}`]);
  }
});

type Page = ReturnType<typeof home>;
/** What happens between the press and the release, and what the coin then says. */
const CALLED_OFF: Readonly<Record<string, readonly [(page: Page) => void, string]>> = {
  "Esc": [({ key }) => key("Escape"), NOTHING_SENT],
  "a slide off the coin": [({ up, dog, left }) => up(dog.element, left), NOTHING_SENT],
  "a long slide on the coin": [({ fire, cat }) => fire(cat.element, "pointermove", { clientX: 60, buttons: 1 }), NOTHING_SENT],
  "a second button": [({ fire, cat }) => fire(cat.element, "pointermove", { buttons: 3 }), NOTHING_SENT],
  "a release the page never heard": [({ fire, cat }) => fire(cat.element, "pointermove", { buttons: 0 }), NOTHING_SENT],
  "a scroll": [({ fire, page }) => fire(page, "scroll"), NOTHING_SENT],
  "a turn of the wheel": [({ fire, cat }) => fire(cat.element, "wheel"), NOTHING_SENT],
  "the window losing focus": [({ fire }) => fire(window as unknown as EventTarget, "blur"), NOTHING_SENT],
  "the mode ending": [({ press }) => press.dispose(), NOTHING_SENT],
  "a new preset": [({ state }) => { state.amount = 50; }, CHANGED],
  "a trade already on its way": [({ state }) => { state.buyBlocked = "Trade on its way"; }, "Trade on its way"],
  "a balance that shrank": [({ state }) => { state.covered = 0; }, NOT_ENOUGH],
};

test("anything that comes between the press and the release sends nothing, and the coin says so", () => {
  for (const [name, [between, words]] of Object.entries(CALLED_OFF)) {
    for (const held of [0, FEEL_HOLD_ARM_MS + UNREAD_STEP_MS]) {
      const page = home();
      page.down(page.cat.element, page.left);
      page.wait(held);
      between(page);
      page.up(page.cat.element, page.left);
      assert.deepEqual(page.sent, [], `${name} after ${held} ms`);
      assert.equal(page.cat.says(), words, `${name} after ${held} ms`);
    }
  }
});

test("only a plain mouse press trades", () => {
  const cases: readonly [Fields, string | null][] = [
    [{ button: 0, buttons: 1, ctrlKey: true }, LEAVE_FIRST],
    [{ button: 0, buttons: 1, metaKey: true }, LEAVE_FIRST],
    [{ button: 0, buttons: 1, shiftKey: true }, LEAVE_FIRST],
    [{ button: 0, buttons: 1, altKey: true }, LEAVE_FIRST],
    [{ button: 1, buttons: 4 }, LEAVE_FIRST],
    [{ button: 0, buttons: 3 }, null],
    [{ button: 0, buttons: 1, pointerType: "touch" }, MOUSE_ONLY],
    [{ button: 0, buttons: 1, pointerType: "pen" }, MOUSE_ONLY],
  ];
  for (const [fields, words] of cases) {
    const { cat, down, up, sent } = home();
    down(cat.element, fields);
    up(cat.element, fields);
    assert.deepEqual(sent, [], JSON.stringify(fields));
    assert.equal(cat.says(), words, JSON.stringify(fields));
  }
});

test("a press the trader did not aim is refused: a list that moved, a page that scrolled, a window just back, an open menu", () => {
  const first: Readonly<Record<string, (page: Page) => void>> = {
    // The mouse was at 10, 10 when the list brought the other coin there, standing still or on its way.
    "a coin that slid under a still mouse": ({ fire, dog }) => { dog.box.left = 0; fire(dog.element, "pointerover"); },
    "a coin that slid under a moving mouse": ({ point, dog }) => { dog.box.left = 0; point(dog.element, 14); },
    "a coin that slid there just before the press": ({ dog }) => { dog.box.left = 0; },
    "a scroll": ({ fire, page }) => fire(page, "scroll"),
    "a wheel": ({ fire, page }) => fire(page, "wheel"),
    "a window just clicked": ({ state }) => { state.focused = false; },
    "a window that just came back": ({ fire }) => fire(window as unknown as EventTarget, "focus"),
    "an open menu": ({ state }) => { state.taken = true; },
  };
  for (const [name, before] of Object.entries(first)) {
    const page = home();
    before(page);
    page.down(page.dog.element, page.left);
    page.up(page.dog.element, page.left);
    assert.deepEqual(page.sent, [], name);
    assert.equal(page.dog.says(), CLICK_AGAIN, name);
    Object.assign(page.state, { focused: true, taken: false });
    page.wait(SETTLE_MS);
    page.down(page.dog.element, page.left);
    page.up(page.dog.element, page.left);
    assert.deepEqual(page.sent, ["dog buy 2"], `${name}, then settled`);
  }
});

test("moving to another coin trades at once; a ticker scrolling elsewhere does not stop it", () => {
  const { cat, dog, down, up, left, right, sent, point, fire, page } = home();
  down(cat.element, left);
  up(cat.element, left);
  const ticker = document.createElement("div");
  page.append(ticker);
  fire(ticker, "scroll");
  point(dog.element, 40);
  down(dog.element, right, { clientX: 40 });
  up(dog.element, right, { clientX: 40 });
  assert.deepEqual(sent, ["cat buy 2", "dog sell 25%"]);
});

test("a double click is one trade, and a mouse button already down when the mode starts is none", () => {
  const { cat, down, up, left, sent, wait } = home();
  up(cat.element, left);
  assert.deepEqual(sent, []);
  down(cat.element, left);
  up(cat.element, left);
  wait(DOUBLE_CLICK_MS - 1);
  down(cat.element, left);
  up(cat.element, left);
  assert.deepEqual(sent, ["cat buy 2"]);
});

test("a coin not held says so on a right click", () => {
  const { cat, down, up, right, sent } = home({ sellBlocked: "You don’t hold this coin" });
  down(cat.element, right);
  up(cat.element, right);
  assert.deepEqual(sent, []);
  assert.equal(cat.says(), "You don’t hold this coin");
});

test("Esc drops a held trade first and leaves only on the next press; an open menu keeps its Esc", () => {
  const { cat, down, up, left, key, sent, state } = home();
  down(cat.element, left);
  key("Escape");
  key("Escape", { repeat: true });
  assert.equal(state.left, 0);
  up(cat.element, left);
  assert.deepEqual(sent, []);
  state.taken = true;
  key("Escape");
  assert.equal(state.left, 0);
  state.taken = false;
  key("Escape");
  assert.equal(state.left, 1);
});

test("the browser's menu stays shut on a coin, and where a right press that began on one ends", () => {
  const { cat, page, down, up, fire, right } = home();
  assert.equal(fire(cat.element, "contextmenu").defaultPrevented, true);
  down(cat.element, right);
  up(page, right);
  assert.equal(fire(page, "contextmenu").defaultPrevented, true);
  assert.equal(fire(page, "contextmenu").defaultPrevented, false);
});
