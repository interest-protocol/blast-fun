import assert from "node:assert/strict";
import test from "node:test";

import { BUY_MODE_COIN, SETTLE_MS, type BuyModeCoin, type BuyModeFaceHandle, type BuyModeNews, type BuyModeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { FEEL_HOLD_ARM_MS, FEEL_HOLD_STEP_MS } from "#web/components/blast-feel/feel-hold.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { BuyModePress, CANCELED, CHANGED, CLICK_AGAIN, LEAVE_FIRST, LONGEST_HOLD_MS, MOUSE_ONLY, PAGE_MOVED, SCROLL_MS, SENT_MS, UNREAD_STEP_MS } from "./buy-mode-press.ts";

const { document, window } = installTestDom();

type Fields = Record<string, unknown>;
const LEFT = { button: 0, buttons: 1 };
const RIGHT = { button: 2, buttons: 2 };
const FRAME_MS = 16;
/** A step counts this long after it was drawn: the frame that shows it, then the time to read it. */
const READ_MS = 2 * FRAME_MS + UNREAD_STEP_MS;
/** Words are gone once a frame without them was on screen. */
const GONE_MS = 2 * FRAME_MS;
const SOLD_OUT = "You hold no CAT";

/** Two coins on a page, a mouse, and a clock that moves only when told. */
function home({ rested = SETTLE_MS, mac = false, ...change }: Partial<{ covered: number; sellBlocked: string; rested: number; mac: boolean }> = {}) {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock = {
    setTimeout(run: () => void, ms: number) { timers.set(++id, { at: now + ms, run }); return id; },
    clearTimeout(timer: number) { timers.delete(timer); },
    setInterval: () => 0, clearInterval() {}, cancelAnimationFrame() {},
    requestAnimationFrame(run: (time: number) => void) { return clock.setTimeout(() => run(now), state.busy + FRAME_MS); },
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
  const state = { busy: 0, taken: false, focused: true, left: 0, amount: 2, covered: 4, terms: "0xme", setting: { buy: "2 SUI", sell: "SUI" }, setAt: 0, buyBlocked: undefined as string | undefined, held: true as boolean | null, aim: null as boolean | null, ...change };
  const news: { now: BuyModeNews } = { now: null };
  const faces = new Map<Element, BuyModeFaceHandle>();
  const page = document.createElement("main");
  document.body.replaceChildren(page);
  const add = (first: string, left: number) => {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 72 }) as DOMRect;
    const box = { left, top: 0 };
    const name = { key: first };
    element.setAttribute(BUY_MODE_COIN, "");
    element.innerHTML = `<a data-page href="/coin/${first}">${first}</a><button data-copy>Copy</button><a data-x href="https://x.com/${first}"><i>X</i></a>`;
    page.append(element);
    const shown: BuyModeView[] = [];
    const coin: () => BuyModeCoin = () => ({
      key: name.key, coinType: name.key, symbol: name.key, held: state.held, readAt: 1, href: `/coin/${first}`, wallet: "0xme", terms: state.terms, setting: state.setting,
      buy: { steps: [1, 2, 3, 4].map((by) => `Buy ${state.amount * by} SUI`), covered: state.covered, blocked: state.buyBlocked, send: (step) => sent.push(`${name.key} buy ${state.amount * (step + 1)}`) },
      sell: { steps: ["Sell 25%", "Sell 50%", "Sell 75%", "Sell 100%"], into: "SUI", covered: 4, blocked: state.sellBlocked, send: (step) => sent.push(`${name.key} sell ${25 * (step + 1)}%`) },
    });
    faces.set(element, { coin, box: () => box, setAt: () => state.setAt, show: (view) => shown.push(view) });
    const part = (selector: string) => element.querySelector(selector)!;
    return {
      element, box, name, part,
      view: () => shown.at(-1) ?? null,
      says: () => { const view = shown.at(-1); return view ? "note" in view ? view.note : view.text : null; },
    };
  };
  const cat = add("cat", 0);
  const dog = add("dog", 30);

  const fire = (target: EventTarget, type: string, fields: Fields = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    const all: Fields = { pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 10, button: 0, buttons: 0, detail: 1, timeStamp: now, ...fields };
    for (const [field, value] of Object.entries(all)) Object.defineProperty(event, field, { value });
    target.dispatchEvent(event as unknown as Event);
    return event;
  };
  const scope = new FeelScope(clock);
  const press = new BuyModePress({
    scope, events: window as unknown as Window, clicks: document, faces, mac,
    taken: () => state.taken, focused: () => state.focused, now: () => now,
    tell: (say) => { news.now = say; }, aim: (held) => { state.aim = held; }, leave: () => { state.left += 1; },
  });
  const down = (at: Element, button: Fields, more: Fields = {}) => {
    fire(at, "pointerdown", { ...button, ...more });
    return fire(at, "mousedown", { ...button, ...more });
  };
  const up = (at: Element, button: Fields, more: Fields = {}) => fire(at, "pointerup", { ...button, buttons: 0, ...more });
  // The coins have stood still since the mode turned on.
  wait(rested);
  return {
    cat, dog, add, faces, page, press, scope, sent, news, state, wait, fire, down, up,
    click: (at: Element, button: Fields, more: Fields = {}) => { down(at, button, more); up(at, button, more); },
    key: (key: string, more: Fields = {}) => fire(document.body, "keydown", { key, repeat: false, ...more }),
  };
}

test("a click buys the preset, a right click sells a quarter, and each goes at the release", () => {
  const { cat, down, up, sent, wait } = home();
  down(cat.element, LEFT);
  assert.equal(cat.says(), "Buy 2 SUI");
  assert.deepEqual(sent, []);
  up(cat.element, LEFT);
  assert.deepEqual(sent, ["cat buy 2"]);
  wait(SENT_MS + GONE_MS);
  down(cat.element, RIGHT);
  assert.equal(cat.says(), "Sell 25%");
  up(cat.element, RIGHT);
  assert.deepEqual(sent, ["cat buy 2", "cat sell 25%"]);
});

test("a hold climbs one step at a time and sends the step on the coin", () => {
  for (const [button, words, trade] of [[LEFT, "Buy 6 SUI", "cat buy 6"], [RIGHT, "Sell 75%", "cat sell 75%"]] as const) {
    const page = home();
    page.down(page.cat.element, button);
    page.wait(FEEL_HOLD_ARM_MS + 2 * FEEL_HOLD_STEP_MS + READ_MS);
    assert.equal(page.cat.says(), words);
    page.up(page.cat.element, button);
    assert.deepEqual(page.sent, [trade]);
  }
});

test("a sale held with a still mouse goes on when the coin's words appear under it", () => {
  const { cat, down, up, fire, sent, wait } = home();
  down(cat.element, RIGHT);
  // Chrome says the mouse entered the words, and leaves the held button out.
  fire(cat.element, "pointerover", { buttons: 0 });
  wait(FEEL_HOLD_ARM_MS + FEEL_HOLD_STEP_MS + READ_MS);
  up(cat.element, RIGHT);
  assert.deepEqual(sent, ["cat sell 50%"]);
});

test("a release right on a new step sends neither that step nor the one before", () => {
  const { cat, down, up, sent, wait } = home();
  down(cat.element, LEFT);
  wait(FEEL_HOLD_ARM_MS + FEEL_HOLD_STEP_MS + READ_MS - 1);
  assert.equal(cat.says(), "Buy 4 SUI");
  up(cat.element, LEFT);
  assert.deepEqual(sent, []);
  assert.equal(cat.says(), CHANGED);
});

test("a release the page hears late, or a step the page draws late, trades nothing the trader had not read", () => {
  const late = home();
  late.down(late.cat.element, RIGHT);
  late.wait(FEEL_HOLD_ARM_MS + 3 * FEEL_HOLD_STEP_MS);
  assert.equal(late.cat.says(), "Sell 100%");
  // Let go 10 ms after the step came, while the page was busy: heard long after.
  const at = FEEL_HOLD_ARM_MS + 3 * FEEL_HOLD_STEP_MS + SETTLE_MS + 10;
  late.wait(READ_MS + 60);
  late.up(late.cat.element, RIGHT, { timeStamp: at });
  assert.deepEqual(late.sent, []);
  assert.equal(late.cat.says(), CHANGED);

  const slow = home();
  slow.state.busy = 200;
  slow.down(slow.cat.element, RIGHT);
  slow.wait(FEEL_HOLD_ARM_MS + 3 * FEEL_HOLD_STEP_MS + READ_MS + 60);
  slow.up(slow.cat.element, RIGHT);
  assert.deepEqual(slow.sent, []);
});

test("a buy never climbs past the wallet", () => {
  const { cat, down, up, sent, wait } = home({ covered: 2 });
  down(cat.element, LEFT);
  wait(FEEL_HOLD_ARM_MS + 5 * FEEL_HOLD_STEP_MS + READ_MS);
  assert.equal(cat.says(), "Buy 4 SUI");
  up(cat.element, LEFT);
  assert.deepEqual(sent, ["cat buy 4"]);
});

test("Copy and a link keep their own job; a link to the coin's own page is the coin", () => {
  const { cat, fire, click, sent } = home();
  for (const part of ["[data-copy]", "[data-x]", "[data-x] i"]) {
    for (const button of [LEFT, RIGHT]) click(cat.part(part), button);
    assert.equal(fire(cat.part(part), "click").defaultPrevented, false, part);
    assert.equal(fire(cat.part(part), "contextmenu").defaultPrevented, false, part);
  }
  assert.deepEqual(sent, []);
  assert.equal(cat.says(), null);
  click(cat.part("[data-page]"), LEFT);
  assert.deepEqual(sent, ["cat buy 2"]);
});

test("the mouse never opens a coin while the mode is on, and the keyboard still does", () => {
  const { cat, page, fire } = home();
  const link = cat.part("[data-page]");
  assert.equal(fire(link, "click").defaultPrevented, true);
  assert.equal(fire(link, "auxclick", { button: 1 }).defaultPrevented, true);
  assert.equal(fire(link, "dragstart").defaultPrevented, true);
  assert.equal(fire(link, "click", { detail: 0 }).defaultPrevented, false);
  assert.equal(fire(page, "click").defaultPrevented, false);
});

type Page = ReturnType<typeof home>;
/** What happens between the press and the release, and what the coin then says. */
const CALLED_OFF: Readonly<Record<string, readonly [(page: Page) => void, string]>> = {
  "Esc": [({ key }) => key("Escape"), CANCELED.buy],
  "any other key": [({ key }) => key("Shift", { shiftKey: true }), CANCELED.buy],
  "a slide onto another coin": [({ fire, dog }) => fire(dog.element, "pointerover", { buttons: 1 }), CANCELED.buy],
  "a slide off and back": [({ fire, page, cat }) => { fire(page, "pointerover", { buttons: 1 }); fire(cat.element, "pointerover", { buttons: 1 }); }, CANCELED.buy],
  "a slide onto its Copy": [({ fire, cat }) => fire(cat.part("[data-copy]"), "pointerover", { buttons: 1 }), CANCELED.buy],
  "a slide off and back inside one move": [({ fire, cat }) => fire(cat.element, "pointermove", {
    buttons: 1, getCoalescedEvents: () => [{ clientX: 10, clientY: -2 }, { clientX: 10, clientY: 1 }],
  }), CANCELED.buy],
  "a long slide on the coin": [({ fire, cat }) => fire(cat.element, "pointermove", { clientX: 60, buttons: 1 }), CANCELED.buy],
  "a second button": [({ fire, cat }) => fire(cat.element, "pointermove", { buttons: 3 }), CANCELED.buy],
  "a release the page never heard": [({ fire, cat }) => fire(cat.element, "pointermove", { buttons: 0 }), CANCELED.buy],
  "a scroll": [({ fire, page }) => fire(page, "scroll"), PAGE_MOVED],
  "a turn of the wheel": [({ fire, cat }) => fire(cat.element, "wheel"), PAGE_MOVED],
  "a bar of the browser that pushes the page down": [({ fire }) => fire(window as unknown as EventTarget, "resize"), PAGE_MOVED],
  "the window losing focus": [({ fire }) => fire(window as unknown as EventTarget, "blur"), CANCELED.buy],
  "a focus lost without a word": [({ state }) => { state.focused = false; }, CANCELED.buy],
  "a dialog that opened": [({ state }) => { state.taken = true; }, CANCELED.buy],
  "the mode ending": [({ press }) => press.dispose(), CANCELED.buy],
  "the coin leaving the list": [({ faces, cat }) => faces.delete(cat.element), CANCELED.buy],
  "another coin in its place": [({ cat }) => { cat.name.key = "frog"; }, CHANGED],
  "a new preset": [({ state }) => { state.amount = 50; }, CHANGED],
  "another wallet": [({ state }) => { state.terms = "0xother"; }, CHANGED],
  "another pay coin": [({ state }) => { state.setting = { ...state.setting, buy: "2 USDC" }; }, CHANGED],
  "a trade already on its way": [({ state }) => { state.buyBlocked = "Trade on its way"; }, "Trade on its way"],
  "a balance that shrank": [({ state }) => { state.covered = 0; }, "Not enough SUI"],
};

test("anything that comes between the press and the release sends nothing, and the coin says so", () => {
  for (const [name, [between, words]] of Object.entries(CALLED_OFF)) {
    for (const held of [0, FEEL_HOLD_ARM_MS + READ_MS]) {
      const page = home();
      page.down(page.cat.element, LEFT);
      page.wait(held);
      between(page);
      // A coin that left takes its element with it, so the release lands on the page.
      const target = page.faces.has(page.cat.element) ? page.cat.element : page.page;
      page.up(target, LEFT);
      assert.deepEqual(page.sent, [], `${name} after ${held} ms`);
      assert.equal(page.cat.says(), words, `${name} after ${held} ms`);
    }
  }
});

test("while a trade of the coin is on its way no press on it is told to click again, whatever ends or refuses it", () => {
  const already = "Already buying, one click is enough";
  for (const [name, [between]] of Object.entries(CALLED_OFF)) {
    const page = home();
    page.down(page.cat.element, LEFT);
    page.state.buyBlocked = already;
    page.state.terms = "0xme,trade";
    between(page);
    page.up(page.faces.has(page.cat.element) ? page.cat.element : page.page, LEFT);
    // The coin that took the place can have a trade on its way of its own: that is not what was pressed.
    const words = name === "another coin in its place" ? CHANGED : already;
    if (page.state.buyBlocked === already) assert.equal(page.cat.says(), words, name);
    assert.deepEqual(page.sent, [], name);
  }
  for (const before of [
    ({ state }: Page) => { state.focused = false; },
    ({ state }: Page) => { state.taken = true; },
    ({ fire }: Page) => fire(window as unknown as EventTarget, "resize"),
  ]) {
    const page = home();
    page.state.buyBlocked = already;
    before(page);
    page.click(page.cat.element, LEFT);
    assert.equal(page.cat.says(), already);
    assert.deepEqual(page.sent, []);
  }
});

test("a release off the coin or with a key down trades nothing, even when no move was heard first", () => {
  for (const release of [
    ({ up, dog }: Page) => up(dog.element, LEFT),
    ({ up, cat }: Page) => up(cat.element, LEFT, { shiftKey: true }),
    ({ up, cat }: Page) => up(cat.element, LEFT, { buttons: 2 }),
  ]) {
    const page = home();
    page.down(page.cat.element, LEFT);
    release(page);
    assert.deepEqual(page.sent, []);
    assert.equal(page.cat.says(), CANCELED.buy);
  }
});

test("a release that never comes sends nothing, and leaves nothing running", () => {
  const { cat, down, up, sent, wait } = home();
  down(cat.element, LEFT);
  wait(LONGEST_HOLD_MS);
  assert.equal(cat.says(), CANCELED.buy);
  up(cat.element, LEFT);
  assert.deepEqual(sent, []);
});

test("a hold ends by itself, with words, when its coin leaves the list or what it stands on changes", () => {
  for (const [change, held, words] of [
    [({ state }: Page) => { state.buyBlocked = "Can’t trade this coin here"; }, 0, "Can’t trade this coin here"],
    [({ state }: Page) => { state.terms = "0xother"; }, FEEL_HOLD_ARM_MS + READ_MS, CHANGED],
  ] as const) {
    const page = home();
    page.down(page.cat.element, LEFT);
    page.wait(held);
    change(page);
    page.wait(250);
    assert.equal(page.cat.says(), words);
    page.up(page.cat.element, LEFT);
    assert.deepEqual(page.sent, []);
  }
});

test("a small move inside the coin keeps the hold", () => {
  const { cat, down, fire, up, sent } = home();
  down(cat.element, LEFT);
  fire(cat.element, "pointermove", { clientX: 12, buttons: 1, getCoalescedEvents: () => [{ clientX: 11, clientY: 10 }, { clientX: 12, clientY: 10 }] });
  up(cat.element, LEFT);
  assert.deepEqual(sent, ["cat buy 2"]);
});

test("one move that touches the first pixel past the coin is a slide off it", () => {
  const { cat, down, fire, up, sent } = home();
  down(cat.element, RIGHT, { clientY: 71 });
  fire(cat.element, "pointermove", { buttons: 2, clientY: 71, getCoalescedEvents: () => [{ clientX: 10, clientY: 72 }, { clientX: 10, clientY: 71 }] });
  up(cat.element, RIGHT, { clientY: 71 });
  assert.deepEqual(sent, []);
});

test("a click the page hears late is judged by when it was made: a coin just moved, another wallet, a page just scrolled", () => {
  const changes: Readonly<Record<string, (page: Page) => void>> = {
    "a coin that took another's place": ({ dog }) => { dog.box.top = 72; },
    "another wallet": ({ state }) => { state.terms = "0xother"; },
    "a scroll": ({ fire, page }) => fire(page, "scroll"),
  };
  for (const [name, change] of Object.entries(changes)) {
    const page = home();
    change(page);
    page.wait(SETTLE_MS + 300);
    const madeAt = SETTLE_MS + 110;
    page.down(page.dog.element, LEFT, { timeStamp: madeAt });
    page.up(page.dog.element, LEFT, { timeStamp: madeAt + 50 });
    assert.deepEqual(page.sent, [], name);
    assert.equal(page.dog.says(), CLICK_AGAIN, name);
  }
});

test("an amount or a pay coin the trader just set counts at once: one click buys it", () => {
  const { cat, click, sent, state, wait } = home();
  Object.assign(state, { amount: 5, setting: { buy: "5 SUI", sell: "SUI" } });
  click(cat.element, LEFT);
  wait(SENT_MS + GONE_MS);
  Object.assign(state, { amount: 9, setting: { buy: "9 USDC", sell: "USDC" } });
  wait(1);
  click(cat.element, LEFT);
  assert.deepEqual(sent, ["cat buy 5", "cat buy 9"]);
});

test("a sale goes by what it pays out, never by the amount of a buy: leaving the amount field with the press stops no sale", () => {
  for (const [setting, trades] of [[{ buy: "0.5 SUI", sell: "SUI" }, ["cat sell 25%"]], [{ buy: "2 SUI", sell: "USDC" }, []]] as const) {
    const { cat, down, sent, state, up } = home();
    down(cat.element, RIGHT);
    state.setting = setting;
    up(cat.element, RIGHT);
    assert.deepEqual([sent, cat.says()], [trades, trades.length ? null : CHANGED]);
  }
});

test("a click made before a new amount was on screen buys neither amount, however late the page hears it", () => {
  const { cat, click, sent, state, wait } = home();
  Object.assign(state, { amount: 50, setting: { buy: "50 SUI", sell: "SUI" }, setAt: SETTLE_MS + 100 });
  wait(200);
  click(cat.element, LEFT, { timeStamp: SETTLE_MS + 40 });
  assert.deepEqual([sent, cat.says()], [[], CLICK_AGAIN]);
  wait(SETTLE_MS);
  click(cat.element, LEFT);
  assert.deepEqual(sent, ["cat buy 50"]);
});

test("however many times a coin that cannot be bought is clicked, it says why until the last click was read", () => {
  for (const clicks of [1, 2, 3, 4, 5]) {
    const { cat, click, sent, state, wait } = home();
    state.buyBlocked = "Not enough SUI";
    for (let each = 0; each < clicks; each += 1) {
      wait(150);
      click(cat.element, LEFT);
    }
    wait(1_500);
    assert.deepEqual([sent, cat.says()], [[], "Not enough SUI"], `${clicks} clicks`);
    wait(100);
    assert.equal(cat.says(), null);
  }
});

test("a click on words that no longer hold only takes them away", () => {
  const { cat, click, sent, state } = home();
  state.buyBlocked = "Not enough SUI";
  click(cat.element, LEFT);
  state.buyBlocked = undefined;
  click(cat.element, LEFT);
  assert.deepEqual([sent, cat.says()], [[], null]);
});

test("a click made on the words does not trade when the page hears it after they are gone", () => {
  const refused = home({ sellBlocked: SOLD_OUT });
  refused.click(refused.cat.element, RIGHT);
  refused.wait(1_590);
  assert.equal(refused.cat.says(), SOLD_OUT);
  refused.wait(20);
  refused.click(refused.cat.element, LEFT, { timeStamp: SETTLE_MS + 1_590 });
  assert.deepEqual(refused.sent, []);

  const sent = home();
  sent.click(sent.cat.element, RIGHT);
  sent.wait(SENT_MS + GONE_MS + 100);
  sent.click(sent.cat.element, RIGHT, { timeStamp: SETTLE_MS + SENT_MS - 10 });
  assert.deepEqual(sent.sent, ["cat sell 25%"], "nor on a sale just sent");
  assert.equal(sent.cat.says(), CLICK_AGAIN);
  sent.wait(SETTLE_MS + GONE_MS);
  sent.click(sent.cat.element, RIGHT);
  assert.deepEqual(sent.sent, ["cat sell 25%", "cat sell 25%"]);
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
    const { cat, click, sent } = home();
    click(cat.element, fields);
    assert.deepEqual(sent, [], JSON.stringify(fields));
    assert.equal(cat.says(), words, JSON.stringify(fields));
  }
});

/** Control and a click, as each Mac browser names its button: the menu comes at the press. */
const CONTROL_CLICKS = [{ button: 0, buttons: 1, ctrlKey: true }, { button: 2, buttons: 1, ctrlKey: true }, { button: 2, buttons: 2, ctrlKey: true }];

test("on a Mac Control and a click sells, two fingers sell, and neither ever buys", () => {
  for (const pressed of [...CONTROL_CLICKS, RIGHT]) {
    const { cat, down, up, fire, key, sent } = home({ mac: true });
    key("Control", { ctrlKey: true });
    down(cat.element, pressed);
    assert.equal(cat.says(), "Sell 25%");
    assert.equal(fire(cat.element, "contextmenu", pressed).defaultPrevented, true);
    fire(cat.element, "pointermove", { ...pressed, clientX: 11 });
    up(cat.element, pressed);
    assert.deepEqual(sent, ["cat sell 25%"], JSON.stringify(pressed));
  }
});

test("on a Mac Control can be let go before the button, and climbs like any hold", () => {
  const { cat, down, up, fire, key, sent, wait } = home({ mac: true });
  down(cat.element, CONTROL_CLICKS[0]!);
  fire(cat.element, "contextmenu", CONTROL_CLICKS[0]);
  wait(FEEL_HOLD_ARM_MS + FEEL_HOLD_STEP_MS + READ_MS);
  key("Control", { ctrlKey: true, repeat: true });
  assert.equal(cat.says(), "Sell 50%");
  up(cat.element, LEFT);
  assert.deepEqual(sent, ["cat sell 50%"]);
});

test("on a Mac Control pressed during a buy calls it off, and Control with another key trades nothing", () => {
  const during = home({ mac: true });
  during.down(during.cat.element, LEFT);
  during.key("Control", { ctrlKey: true });
  during.up(during.cat.element, LEFT, { ctrlKey: true });
  assert.deepEqual(during.sent, []);
  assert.equal(during.cat.says(), CANCELED.buy);
  // The release alone tells it too, should the key never be heard.
  const unheard = home({ mac: true });
  unheard.down(unheard.cat.element, LEFT);
  unheard.up(unheard.cat.element, LEFT, { ctrlKey: true });
  assert.deepEqual(unheard.sent, []);
  // A browser may name Control, or the right button, only after the press.
  for (const [type, late] of [["mousedown", CONTROL_CLICKS[1]], ["mousedown", CONTROL_CLICKS[0]], ["contextmenu", LEFT]] as const) {
    const { cat, down, up, fire, sent } = home({ mac: true });
    down(cat.element, LEFT);
    fire(cat.element, type, late);
    up(cat.element, LEFT);
    assert.deepEqual(sent, [], type);
  }
  for (const more of [{ shiftKey: true }, { metaKey: true }, { altKey: true }, { buttons: 3 }]) {
    const { cat, click, sent } = home({ mac: true });
    click(cat.element, { ...CONTROL_CLICKS[0], ...more });
    assert.deepEqual(sent, [], JSON.stringify(more));
  }
});

test("a press the trader did not aim is refused: a coin that moved or just came, a page that scrolled, a window just back, an open menu", () => {
  const first: Readonly<Record<string, (page: Page) => void>> = {
    "a coin that moved just before the press": ({ dog }) => { dog.box.left = 0; },
    "a coin that moved a moment ago": ({ dog, wait }) => { dog.box.top = 72; wait(SETTLE_MS / 2); },
    "a coin that became another": ({ dog }) => { dog.name.key = "frog"; },
    "a scroll": ({ fire, page }) => fire(page, "scroll"),
    "a wheel": ({ fire, page }) => fire(page, "wheel"),
    "a window just clicked": ({ state }) => { state.focused = false; },
    "a window that just came back": ({ fire }) => fire(window as unknown as EventTarget, "focus"),
    "an open menu": ({ state }) => { state.taken = true; },
  };
  for (const [name, before] of Object.entries(first)) {
    const page = home();
    before(page);
    page.click(page.dog.element, LEFT);
    assert.deepEqual(page.sent, [], name);
    assert.equal(page.dog.says(), CLICK_AGAIN, name);
    Object.assign(page.state, { focused: true, taken: false });
    page.wait(SETTLE_MS + GONE_MS);
    page.click(page.dog.element, LEFT);
    assert.deepEqual(page.sent, [`${page.dog.name.key} buy 2`], `${name}, then settled`);
  }
  const page = home();
  const frog = page.add("frog", 60);
  page.click(frog.element, LEFT);
  assert.deepEqual(page.sent, []);
  assert.equal(frog.says(), CLICK_AGAIN, "a coin that just came");
});

test("a click already on its way when the mode comes on trades nothing", () => {
  for (const between of [0, SETTLE_MS - 1]) {
    const { cat, click, sent, wait } = home({ rested: 0 });
    wait(between);
    for (const button of [LEFT, RIGHT]) click(cat.element, button);
    assert.deepEqual(sent, [], `${between} ms after`);
    assert.equal(cat.says(), CLICK_AGAIN);
  }
});

test("a coin that changed places during a scroll is new there, however short the scroll", () => {
  const { dog, click, sent, fire, page, wait } = home();
  fire(page, "scroll");
  wait(200);
  dog.box.top = 72;
  wait(110);
  click(dog.element, LEFT);
  assert.deepEqual(sent, []);
  assert.equal(dog.says(), CLICK_AGAIN);
});

test("a page the browser just pushed takes no press: the coin now under the mouse is not the one aimed at", () => {
  const { dog, click, sent, fire, wait } = home();
  fire(window as unknown as EventTarget, "resize");
  wait(SCROLL_MS - 1);
  click(dog.element, LEFT);
  assert.deepEqual(sent, []);
  assert.equal(dog.says(), CLICK_AGAIN);
});

test("a scroll that is over, a hover's own lift and a ticker elsewhere stop nothing", () => {
  const { dog, click, sent, fire, page, wait } = home();
  fire(page, "scroll");
  wait(SCROLL_MS);
  dog.box.top -= 3;
  const ticker = document.createElement("div");
  page.append(ticker);
  fire(ticker, "scroll");
  click(dog.element, RIGHT);
  assert.deepEqual(sent, ["dog sell 25%"]);
});

test("one coin after another trades at once", () => {
  const { cat, dog, click, sent } = home();
  click(cat.element, LEFT);
  click(dog.element, RIGHT);
  assert.deepEqual(sent, ["cat buy 2", "dog sell 25%"]);
});

test("a coin that starts over right after its sale still takes no press for the whole pause", () => {
  // The page is looked at soon after the trade, so standing still alone would be enough before the pause is over.
  const { cat, dog, click, faces, sent, wait } = home({ rested: SETTLE_MS + 150 });
  click(cat.element, RIGHT);
  faces.set(cat.element, { ...faces.get(cat.element)! });
  wait(SENT_MS - 1);
  click(cat.element, RIGHT);
  assert.deepEqual(sent, ["cat sell 25%"]);
  assert.equal(cat.says(), CLICK_AGAIN);
  click(dog.element, RIGHT);
  wait(SCROLL_MS + GONE_MS);
  click(cat.element, RIGHT);
  assert.deepEqual(sent, ["cat sell 25%", "dog sell 25%", "cat sell 25%"]);
});

test("every click buys, however fast they come", () => {
  const { cat, click, sent, wait } = home();
  for (const detail of [1, 2, 3, 4]) {
    click(cat.element, LEFT, { detail });
    wait(40);
  }
  assert.deepEqual(sent, Array(4).fill("cat buy 2"));
  assert.equal(cat.says(), null, "no word asks for the click again");
});

test("a double click is one sale, however slow the system's double click is", () => {
  const { cat, click, sent, wait } = home();
  click(cat.element, RIGHT);
  wait(100);
  click(cat.element, RIGHT, { detail: 2 });
  wait(SENT_MS);
  click(cat.element, RIGHT, { detail: 3 });
  assert.deepEqual(sent, ["cat sell 25%"]);
  assert.equal(cat.says(), CLICK_AGAIN);
  wait(2_000);
  click(cat.element, RIGHT);
  assert.deepEqual(sent, ["cat sell 25%", "cat sell 25%"]);
});

test("a fast second click still buys nothing on a coin that just came or on words the first click left", () => {
  const refused = home({ sellBlocked: SOLD_OUT });
  refused.click(refused.cat.element, RIGHT);
  refused.click(refused.cat.element, LEFT, { detail: 2 });
  assert.deepEqual(refused.sent, []);

  const early = home({ rested: SETTLE_MS / 2 });
  early.click(early.cat.element, LEFT);
  early.wait(100);
  early.click(early.cat.element, LEFT, { detail: 2 });
  assert.deepEqual(early.sent, []);
  early.wait(2_000);
  early.click(early.cat.element, LEFT);
  assert.deepEqual(early.sent, ["cat buy 2"]);
});

test("a button already down when the mode starts trades nothing", () => {
  const { cat, up, sent } = home();
  up(cat.element, LEFT);
  assert.deepEqual(sent, []);
});

test("a press on what the coin just said does not trade it: the first clears the words, the next trades", () => {
  const { cat, click, sent, wait } = home({ sellBlocked: SOLD_OUT });
  click(cat.element, RIGHT);
  assert.equal(cat.says(), SOLD_OUT);
  click(cat.element, LEFT);
  assert.deepEqual(sent, []);
  assert.equal(cat.says(), null);
  wait(GONE_MS);
  click(cat.element, LEFT);
  assert.deepEqual(sent, ["cat buy 2"]);
});

test("a sale says what it pays out in, and from the release the coin shows the trade itself", () => {
  const { cat, down, up, sent } = home();
  down(cat.element, RIGHT);
  assert.deepEqual(cat.view(), { side: "sell", text: "Sell 25%", into: "SUI", step: 0, steps: 4 });
  up(cat.element, RIGHT);
  assert.deepEqual(sent, ["cat sell 25%"]);
  assert.equal(cat.view(), null);
});

test("the bar says the trade being held and every refusal, and an older note that ends does not silence it", () => {
  const { cat, dog, down, click, news, wait } = home({ sellBlocked: SOLD_OUT });
  click(cat.element, RIGHT);
  assert.deepEqual(news.now, { symbol: "cat", view: { note: SOLD_OUT } });
  wait(1_500);
  down(dog.element, LEFT);
  wait(200);
  assert.equal(cat.says(), null);
  assert.equal(news.now?.symbol, "dog");
  assert.deepEqual(news.now?.view, dog.view());
});

test("the bar knows whether the wallet holds the coin under the mouse, and hears it when that changes", () => {
  const { cat, page, press, fire, state, wait } = home();
  fire(cat.part("[data-copy]"), "pointerover");
  assert.equal(state.aim, true, "its own controls are the coin too");
  state.held = false;
  wait(300);
  assert.equal(state.aim, false, "under a still mouse");
  state.held = null;
  wait(300);
  assert.equal(state.aim, null);
  state.held = false;
  fire(cat.element, "pointerover");
  fire(page, "pointerover");
  assert.equal(state.aim, null, "off the coins");
  fire(cat.element, "pointerover");
  press.dispose();
  assert.equal(state.aim, null);
});

test("Esc drops a held trade first and leaves only on the next press; an open menu keeps its Esc", () => {
  const { cat, down, up, key, sent, state } = home();
  down(cat.element, LEFT);
  key("Escape");
  key("Escape", { repeat: true });
  assert.equal(state.left, 0);
  up(cat.element, LEFT);
  assert.deepEqual(sent, []);
  state.taken = true;
  key("Escape");
  assert.equal(state.left, 0);
  state.taken = false;
  key("Escape");
  assert.equal(state.left, 1);
});

test("the browser's menu stays shut on a coin, and where a right press that began on one ends", () => {
  const { cat, page, down, up, fire } = home();
  assert.equal(fire(cat.element, "contextmenu").defaultPrevented, true);
  down(cat.element, RIGHT);
  up(page, RIGHT);
  assert.equal(fire(page, "contextmenu").defaultPrevented, true);
  assert.equal(fire(page, "contextmenu").defaultPrevented, false);
});
