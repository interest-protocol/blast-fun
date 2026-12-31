import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { MainAction, type MainActionProps } from "./MainAction.tsx";

type Sent = readonly [type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel" | "lostpointercapture" | "keydown" | "keyup" | "click" | "contextmenu", init?: PointerEventInit & KeyboardEventInit & { at?: number }];

/** Pointer 1 is the mouse; every other one is a finger, the first on the screen and so primary, as the mouse always is. */
const pointer = (pointerId: number, at: number) => ({ at, pointerId, pointerType: pointerId === 1 ? "mouse" : "touch" });
/** A click from a finger or mouse counts clicks in `detail`; one from a key or a screen reader has 0. */
const down = (pointerId = 1, at = 0): Sent => ["pointerdown", pointer(pointerId, at)];
const up = (pointerId = 1, at = 0): Sent[] => [["pointerup", pointer(pointerId, at)], ["click", { ...pointer(pointerId, at), detail: 1 }]];
/** A second finger put down beside the first is not primary, and never clicks. */
const second = ([type, init]: Sent): Sent => [type, { ...init, isPrimary: false }];
const anonymous = (events: Sent[]): Sent[] => events.map(([type, init]) => type === "click" ? [type, { ...init, pointerId: -1, pointerType: "" }] : [type, init]);
const SHIFT: Sent[] = [["keydown", { key: "Shift" }], ["keyup", { key: "Shift" }]];
const SPACE_DOWN: Sent = ["keydown", { key: " " }];
const SPACE_UP: Sent[] = [["keyup", { key: " " }], ["click"]];

/** Goes on from test to test, as on a real page. */
let clock = 0;

async function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  const ran: string[] = [];
  let key = 0;
  const draw = (props: Partial<MainActionProps>) => act(async () => root.render(<MainAction key={key} onPress={() => ran.push("trade")} verb="Buy PIP" {...props} />));
  const pause = () => { clock += 10_000; };
  pause();
  const send = async (...events: Sent[]) => {
    const sent = events.map(([type, { at = 0, ...init } = {}]) => {
      const Event = type.startsWith("key") ? window.KeyboardEvent : window.PointerEvent;
      const event = new Event(type, { bubbles: true, cancelable: true, isPrimary: true, ...init });
      Object.defineProperty(event, "timeStamp", { value: clock + at });
      return event;
    });
    await act(async () => { for (const event of sent) host.querySelector("button")!.dispatchEvent(event); });
    return sent;
  };
  return {
    ran,
    send,
    draw,
    press: (at = 0) => send(down(1, at), ...up(1, at)),
    button: () => host.querySelector("button")!,
    /** Nobody touches the button for a while. */
    pause,
    /** Another button takes its place. */
    replace: (props: Partial<MainActionProps>) => { key += 1; return draw(props); },
    /** The events' own timers run. */
    settle: (ms = 1) => act(async () => t.mock.timers.tick(ms)),
    said: () => host.querySelector('[role="status"]')!.textContent,
  };
}

test("a blocked main button says why and never trades; a press goes to the missing field, and with nowhere to go it is off", async (t) => {
  const view = await mount(t);
  await view.draw({ block: { reason: "Enter an amount", goTo: () => view.ran.push("field") } });
  assert.deepEqual([view.button().textContent, view.said()], ["Enter an amount", "Enter an amount"]);
  assert.equal(view.button().getAttribute("aria-disabled"), null, "a press leads somewhere, so it is not announced as off");
  await view.press();
  assert.deepEqual(view.ran, ["field"]);
  await view.draw({ block: { reason: "This coin isn’t trading right now", tone: "wrong" } });
  assert.equal(view.button().getAttribute("aria-disabled"), "true");
  assert.equal(view.button().disabled, false, "the reason stays in reach of the keyboard");
  assert.equal(view.said(), "This coin isn’t trading right now");
  await view.press();
  assert.deepEqual(view.ran, ["field"]);
});

test("the second tap of a double tap never trades, whatever the first one did", async (t) => {
  const view = await mount(t);
  const run = () => { view.ran.push("first"); };
  const firsts: Record<string, [button: Partial<MainActionProps>, does: string[]]> = {
    "a fix": [{ block: { reason: "Use $5 minimum", fix: run } }, ["first"]],
    "a reason that leads somewhere": [{ block: { reason: "Not enough SUI", tone: "wrong", goTo: run } }, ["first"]],
    "a reason with nowhere to go": [{ block: { reason: "Not enough SUI for the network fee", tone: "wrong" } }, []],
    "another action": [{ verb: "Retry progress", onPress: run }, ["first"]],
    "the same action, whose price then got worse": [{ verb: "Buy 47,604 PIP", onPress: run }, ["first"]],
    "a trade under way": [{ working: "Buying…" }, []],
    "a finished trade": [{ done: "Bought" }, []],
    "a button that waited, and still says the same": [{ verb: "Buy 40,000 PIP", waiting: true }, []],
  };
  const taps: Record<string, (at: number) => Sent[]> = {
    finger: (at) => [["pointerdown", { at, pointerId: 2, pointerType: "touch" }], ["pointerup", { at: at + 30, pointerId: 2, pointerType: "touch" }], ["click", { at: at + 30, pointerId: 2, detail: 1 }]],
    mouse: (at) => [down(1, at), ...up(1, at)],
    Enter: (at) => [["keydown", { key: "Enter", at }], ["click", { at }], ["keyup", { key: "Enter", at }]],
    Space: (at) => [["keydown", { key: " ", at }], ["keyup", { key: " ", at }], ["click", { at }]],
    "a screen reader's click": (at) => [["click", { at }]],
  };
  for (const [first, [button, does]] of Object.entries(firsts)) {
    for (const [tap, events] of Object.entries(taps)) {
      for (const next of [view.draw, view.replace]) {
        for (const gap of [50, 150, 300]) {
          await view.draw(button);
          await view.send(...events(0));
          await next({ verb: "Buy 40,000 PIP" });
          await view.send(...events(gap));
          assert.deepEqual(view.ran, does, `${tap}, ${gap} ms after ${first}`);
          await view.send(...events(gap + 600));
          assert.deepEqual(view.ran.splice(0), [...does, "trade"], "a press of its own counts");
          view.pause();
        }
      }
    }
  }
});

test("nor does a second press that began too soon and clicked late, whatever was pressed in between", async (t) => {
  const view = await mount(t);
  await view.draw({});
  const [lift, click] = up(2, 600);
  // A click that names no pointer can belong to either touch.
  const between: Record<string, Sent[]> = { "nothing": [], "a key": [SPACE_DOWN], "the next touch, with the same number": [down(2, 530)], "another finger's whole tap": [down(3, 510), ...up(3, 530)] };
  for (const [name, events] of Object.entries(between)) {
    await view.press();
    await view.send(down(2, 400), lift!, ...anonymous([...events, click!]));
    assert.deepEqual(view.ran.splice(0), ["trade"], name);
    view.pause();
    await view.send(["pointercancel", { pointerId: 2 }], ["keyup", { key: " " }]);
    await view.settle();
  }
});

test("nor does a tap right after a click made while another mouse button was down", async (t) => {
  const view = await mount(t);
  await view.draw({});
  await view.send(["click", { detail: 1, pointerId: 1, buttons: 4 }]);
  await view.press(150);
  assert.deepEqual(view.ran, []);
});

test("tapping on and on gets through: an ignored tap does not start the half second again", async (t) => {
  const view = await mount(t);
  const tap = (at: number) => view.send(down(1, at), ...anonymous(up(1, at)));
  await view.draw({ waiting: true });
  await tap(0);
  await view.draw({});
  await tap(300);
  assert.deepEqual(view.ran, []);
  await tap(600);
  assert.deepEqual(view.ran, ["trade"]);
});

test("nor does the second tap when the reason clears while the first one is still down", async (t) => {
  const view = await mount(t);
  const taps: Record<string, [begins: Sent, ends: Sent[]]> = { "finger or mouse": [down(), up(1, 100)], Space: [SPACE_DOWN, SPACE_UP] };
  for (const [tap, [begins, ends]] of Object.entries(taps)) {
    await view.draw({ block: { reason: "Not enough SUI", tone: "wrong", goTo: () => view.ran.push("field") } });
    await view.send(begins);
    await view.draw({});
    await view.send(...ends);
    await view.press(200);
    assert.deepEqual(view.ran, [], tap);
    await view.press(800);
    assert.deepEqual(view.ran.splice(0), ["trade"], tap);
    view.pause();
  }
});

test("a press that starts while the button is off or says something else never trades, even when it ends on a ready button", async (t) => {
  const view = await mount(t);
  const states: Partial<MainActionProps>[] = [
    { waiting: true }, { working: "Buying…" }, { done: "Bought" }, { block: { reason: "Not enough SUI", tone: "wrong", goTo: () => view.ran.push("field") } },
    { verb: "Sign in" }, { verb: "Retry" }, { block: { reason: "Use $5 minimum", fix: () => view.ran.push("fix") } },
  ];
  for (const state of states) {
    await view.draw(state);
    await view.send(down());
    await view.draw({});
    await view.send(...SHIFT, ...up());
    assert.deepEqual(view.ran, [], `finger or mouse, ${JSON.stringify(state)}`);

    view.pause();
    await view.draw(state);
    await view.send(SPACE_DOWN);
    await view.draw({});
    await view.send(...SHIFT, ...SPACE_UP);
    assert.deepEqual(view.ran, [], `Space, ${JSON.stringify(state)}`);
    view.pause();
    await view.press();
    assert.deepEqual(view.ran.splice(0), ["trade"], "the next press counts");
    view.pause();
  }
});

test("a press does nothing when the amount or address it would send changed under it", async (t) => {
  const view = await mount(t);
  for (const [events, ends] of [[[down()], up()], [[SPACE_DOWN], SPACE_UP]] as const) {
    view.pause();
    await view.draw({ terms: "SUI 2 0xb" });
    await view.send(...events);
    await view.draw({ terms: "SUI 5 0xb" });
    await view.send(...ends);
    assert.deepEqual(view.ran, []);
  }
  view.pause();
  await view.draw({ terms: "SUI 2 0xb" });
  const [lift, click] = up(2);
  await view.send(down(2), lift!);
  await view.draw({ terms: "SUI 5 0xb" });
  await view.settle(1_000);
  await view.send(click!);
  assert.deepEqual(view.ran, [], "a click so late that its press is forgotten");
  view.pause();
  await view.press();
  assert.deepEqual(view.ran, ["trade"], "the next press sends what it shows");
});

// Astra, 2026-12-31: Boost, coin names and Publish dropped a click that came after the press was forgotten.
test("a button with terms still takes a click that comes late, but only its own press's", async (t) => {
  const view = await mount(t);
  const terms = "SUI 2 0xb";
  for (const id of [1, 2]) for (const name of [(events: Sent[]) => events, anonymous]) {
    const [lift, click] = up(id);
    const go = async (between: () => Promise<unknown>, ran: string[], why: string) => {
      await view.draw({ terms });
      await view.send(down(id), lift!);
      await view.settle(1_000);
      await between();
      await view.send(...name([["click", { ...click![1], at: 1_100 }]]));
      assert.deepEqual(view.ran.splice(0), ran, `${why}, pointer ${id}`);
      await view.send(["pointercancel", { pointerId: 3 }]);
      await view.settle(1_000);
      view.pause();
    };
    await go(async () => {}, ["trade"], "nothing else happened");
    await go(() => view.draw({ terms: "SUI 5 0xb" }), [], "the amount changed");
    await go(() => view.send(down(3, 1_050)), [], "another finger is down");
    await go(() => view.send(down(3, 1_000), up(3, 1_050)[0]!, ["click", { ...up(3)[1]![1], at: 1_060 }]), ["trade"], "another finger tapped, and only that tap counts");
  }
});

test("presses that overlap never trade when they began on a waiting button", async (t) => {
  const view = await mount(t);
  const overlaps: Record<string, [waiting: Sent[], ready: Sent[]]> = {
    "mouse and Space": [[down(), SPACE_DOWN], [...SPACE_UP, ...up()]],
    "mouse and finger": [[down(1), down(2)], [...up(2), ...up(1)]],
    "mouse and finger, in a browser whose click names no pointer": [[down(1), down(2)], [...anonymous(up(2)), ...anonymous(up(1))]],
    "Enter and Space": [[["keydown", { key: "Enter" }], SPACE_DOWN, ["keyup", { key: "Enter" }]], SPACE_UP],
    "Space twice": [[SPACE_DOWN, ...SPACE_UP, SPACE_DOWN], SPACE_UP],
    "a lifted finger whose click comes late": [[down(2), up(2)[0]!], [up(2)[1]!]],
    "Space pressed before the button had the focus": [[], SPACE_UP],
    "left button while the middle one is held": [[["pointermove"]], [["click", { detail: 1, pointerId: 1, buttons: 4 }]]],
  };
  for (const [name, [waiting, ready]] of Object.entries(overlaps)) {
    await view.draw({ waiting: true });
    await view.send(...waiting);
    await view.draw({});
    await view.settle();
    await view.send(...ready);
    assert.deepEqual(view.ran, [], name);
    view.pause();
    await view.press();
    assert.deepEqual(view.ran.splice(0), ["trade"], `${name}: the next press counts`);
    view.pause();
  }
});

test("a press that must go as it began runs what the button did then, or nothing when that is not known", async (t) => {
  const view = await mount(t);
  const priced = (price: string) => view.draw({ asPressed: true, verb: "Place order", onPress: () => view.ran.push(price) });
  const [lift, click] = up() as [Sent, Sent];
  const presses: Record<string, [begins: Sent[], ends: Sent[], ran: string[]]> = {
    "finger or mouse": [[down()], up(), ["old"]],
    "with Shift pressed under it": [[down()], [...SHIFT, ...up()], ["old"]],
    "a finger put down after the price moved, the mouse still down": [[down()], [down(2), ...up(2)], ["new"]],
    "the same, in a browser whose click names no pointer": [[down()], [down(2), ...anonymous(up(2))], ["new"]],
    "a second finger that comes and goes under the first": [[down(2)], [second(down(3)), second(up(3)[0]!), ...up(2)], ["old"]],
    "a click that comes after the next press began": [[down(), lift], [SPACE_DOWN, click], ["old"]],
    "two lifted presses, and a click that names neither": [[down(), lift], [down(2), up(2)[0]!, ...anonymous([up(2)[1]!])], []],
    "Space": [[SPACE_DOWN], SPACE_UP, ["old"]],
    "Enter": [[["keydown", { key: "Enter" }], ["click"]], [["keyup", { key: "Enter" }]], ["old"]],
    "Enter while Space is held": [[SPACE_DOWN], [["keydown", { key: "Enter" }], ["click"], ["keyup", { key: "Enter" }], ...SPACE_UP], ["new"]],
    "a screen reader": [[], [["click"]], ["new"]],
  };
  for (const [name, [begins, ends, ran]] of Object.entries(presses)) {
    await priced("old");
    await view.send(...begins);
    await priced("new");
    await view.send(...ends);
    assert.deepEqual(view.ran.splice(0), ran, name);
    await view.settle(1_000);
    view.pause();
    await view.press();
    assert.deepEqual(view.ran.splice(0), ["new"], `${name}: the next press is its own`);
    view.pause();
  }
  await priced("old");
  await view.send(down(), lift);
  await priced("new");
  await view.settle(550);
  await view.send(click);
  assert.deepEqual(view.ran, [], "a click so late that its press is forgotten");
});

// Astra, 2026-12-31: a finger's events stay with the button it pressed, so its click came after it had slid away.
test("sliding off the button and lifting is a way out, on every way the button or the finger can move", async (t) => {
  const view = await mount(t);
  let top = 600;
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", () => new window.DOMRect(20, top, 350, 48));
  const at = (y: number, x = 200) => ([type, init]: Sent): Sent => [type, { ...init, clientX: x, clientY: y }];
  for (const asPressed of [true, false]) for (const id of [1, 2]) {
    const go = async (name: string, lift: readonly [y: number, x?: number], move = 0, ran: string[] = []) => {
      top = 600;
      await view.draw({ asPressed });
      await view.send(at(620)(down(id)));
      top += move;
      await view.send(...up(id).map(at(...lift)));
      assert.deepEqual(view.ran.splice(0), ran, `${name}, pointer ${id}, as pressed ${asPressed}`);
      await view.settle(1_000);
      view.pause();
    };
    await go("lifted where it pressed", [625], 0, ["trade"]);
    await go("a slide along the button", [620, 340], 0, ["trade"]);
    await go("on the very edge", [648], 0, ["trade"]);
    await go("the button drifting under a finger that stays on it", [602], 5, []);
    await go("the same, the finger still on the button", [606], 5, ["trade"]);
    await go("a finger's middle just past the edge", [649]);
    await go("up onto the keys", [500]);
    await go("out to the side", [620, 390]);
    await go("pulling the sheet down, the button under the finger", [720], 100);
    await go("the button gone from under a still finger", [620], 100);
    await go("the button moved under a finger that is still on it", [630], 16);
  }
  // It is a way out for good, also when everything is back in place at the lift.
  top = 600;
  let scrolled = 0;
  await view.draw({});
  Object.defineProperty(view.button().parentElement!, "scrollTop", { get: () => scrolled });
  const moves: Record<string, [act: () => void, y: number, ran: string[]]> = {
    "a finger that rolls a little": [() => { top = 604; }, 624, ["trade"]],
    "off the button": [() => undefined, 500, []],
    "the button away": [() => { top = 616; }, 626, []],
    "a scroll the browser did not take the finger for": [() => { scrolled = 30; }, 620, []],
  };
  for (const [name, [move, y, ran]] of Object.entries(moves)) {
    await view.send(at(620)(down()));
    move();
    await view.send(at(y)(["pointermove", { pointerId: 1, isPrimary: true, button: -1 }]));
    top = 600;
    scrolled = 0;
    await view.send(...up().map(at(620)));
    assert.deepEqual(view.ran.splice(0), ran, `${name} and back`);
    await view.settle(1_000);
    view.pause();
  }
});

test("a menu that opens under a press takes it over, also when the browser clicks after it", async (t) => {
  const view = await mount(t);
  for (const asPressed of [true, false]) {
    await view.draw({ asPressed });
    await view.send(down(), ["contextmenu"], ...up());
    assert.deepEqual(view.ran, []);
    await view.settle(1_000);
    view.pause();
    await view.press();
    assert.deepEqual(view.ran.splice(0), ["trade"], "the next press counts");
    view.pause();
  }
});

test("a finger that something else takes before it lifts sends nothing; letting go in the usual order does", async (t) => {
  const view = await mount(t);
  await view.draw({ asPressed: true });
  const [lift, ...rest] = up(1);
  const lost: Sent = ["lostpointercapture", lift![1]];
  await view.send(down(1), lost, lift!, ...rest);
  assert.deepEqual(view.ran.splice(0), []);
  await view.settle(1_000);
  view.pause();
  await view.send(down(1), lift!, lost, ...rest);
  assert.deepEqual(view.ran.splice(0), ["trade"]);
});

test("a release while the sheet closes sends nothing, whatever pressed", async (t) => {
  const view = await mount(t);
  await view.draw({});
  const sheet = view.button().parentElement!;
  const presses: Record<string, [Sent[], Sent[]]> = { mouse: [[down()], up()], finger: [[down(2)], up(2)], Space: [[SPACE_DOWN], SPACE_UP], "a screen reader": [[], [["click"]]] };
  for (const mark of ["data-closing", "data-closed", "data-ending-style", "inert"]) for (const [name, [begins, ends]] of Object.entries(presses)) {
    await view.send(...begins);
    sheet.setAttribute(mark, "");
    await view.send(...ends);
    assert.deepEqual(view.ran, [], `${name} under ${mark}`);
    sheet.removeAttribute(mark);
    await view.settle(1_000);
    view.pause();
  }
  await view.press();
  assert.deepEqual(view.ran.splice(0), ["trade"], "open again, it trades");
  view.pause();
  sheet.setAttribute("data-ending-style", "");
  sheet.setAttribute("data-open", "");
  await view.press();
  assert.deepEqual(view.ran, ["trade"], "opened again while it was leaving, before the last frame of its way out");
});

test("a press on a fix never places the order it uncovers, though another press began meanwhile", async (t) => {
  const view = await mount(t);
  const [lift, click] = up() as [Sent, Sent];
  await view.draw({ asPressed: true, block: { reason: "Use 2,530 PIP ($5 minimum)", fix: () => view.ran.push("fix") } });
  await view.send(down(), lift);
  await view.draw({ asPressed: true });
  await view.send(SPACE_DOWN, click);
  assert.deepEqual(view.ran, []);
});

// Astra, 2026-12-23: a finger's click came late, borrowed the mouse's press, and an order went.
test("a click so late that its press is forgotten never borrows another pointer's", async (t) => {
  const view = await mount(t);
  const [lift, click] = up(2, 610) as [Sent, Sent];
  const late: Record<string, Sent> = {
    "named": click,
    "named by its number alone": ["click", { ...click[1], pointerType: "" }],
    "in a browser that names no pointer, before the mouse's press": anonymous([["click", { ...click[1], at: 550 }]])[0]!,
  };
  const order = async (sent: Sent) => {
    await view.draw({ asPressed: true, block: { reason: "Use 2,530 PIP ($5 minimum)", fix: () => view.ran.push("fix") } });
    await view.send(down(2), lift);
    await view.settle(550);
    await view.draw({ asPressed: true });
    return sent;
  };
  for (const [name, sent] of Object.entries(late)) for (const mouse of [1, 0]) {
    await view.send(down(mouse, 600), up(mouse, 600)[0]!, await order(sent));
    assert.deepEqual(view.ran, [], name);
    await view.settle(1_000);
    view.pause();
    await view.press();
    assert.deepEqual(view.ran.splice(0), ["trade"], `${name}: the next press counts`);
    view.pause();
  }
  const right = ([type, init]: Sent): Sent => [type, { ...init, button: 2 }];
  const [unnamed] = anonymous([await order(click)]);
  await view.send(right(down(1, 600)), right(up(1, 600)[0]!), unnamed!);
  assert.deepEqual(view.ran, [], "a right mouse button never clicks, so it has no press to lend");
});

test("no ordinary press is lost", async (t) => {
  const view = await mount(t);
  const presses: Record<string, [before: Partial<MainActionProps>, begins: Sent[], ends: Sent[]]> = {
    "a screen reader's click after Enter on a waiting button": [{ waiting: true }, [["keydown", { key: "Enter" }], ["click"], ["keyup", { key: "Enter" }]], [["click", { at: 500 }]]],
    "a screen reader's click after Space on a waiting button": [{ waiting: true }, [SPACE_DOWN, ...SPACE_UP], [["click", { at: 500 }]]],
    "a figure that moves under the finger": [{ verb: "Buy 47,604 PIP" }, [down()], up()],
    "a finger after one that scrolled away, in a browser whose click names no pointer": [{ waiting: true }, [down(2), ["pointercancel", { pointerId: 2 }]], [down(3), ...anonymous(up(3))]],
    "a tap after a touch on a reason that scrolled away": [{ block: { reason: "Not enough SUI", tone: "wrong" } }, [down(2), ["pointercancel", { pointerId: 2 }]], [down(3, 400), ...up(3, 450)]],
    "a second finger after one that never lifted on the button": [{ waiting: true }, [down(1)], [down(2), ...up(2)]],
    "a tap half a second after an impatient one": [{ waiting: true }, [down(2), ...up(2)], [down(3, 500), ...up(3, 550)]],
    "a finger after a mouse let go beside the button, in a browser whose click names no pointer": [{ waiting: true }, [down(1)], [down(2), ...anonymous(up(2))]],
    "a mouse after it was let go here but pressed elsewhere": [{}, [["pointerup", { pointerId: 1, pointerType: "mouse" }]], [down(1, 60), ...up(1, 90)]],
    "a mouse after a click of its middle button": [{ waiting: true }, [down(), ["pointerup", { pointerId: 1, pointerType: "mouse" }]], [down(1, 60), ...up(1, 90)]],
    "Space": [{}, [SPACE_DOWN], SPACE_UP],
  };
  for (const [name, [before, begins, ends]] of Object.entries(presses)) {
    await view.draw(before);
    await view.send(...begins);
    await view.settle(50);
    await view.draw({ verb: before.verb ? "Buy 47,599.5 PIP" : "Buy PIP" });
    await view.send(...ends);
    assert.deepEqual(view.ran.splice(0), ["trade"], name);
    view.pause();
  }
  await view.draw({ waiting: true });
  await view.press();
  await view.draw({});
  await view.send(down(1, 500));
  await view.settle(1_000);
  await view.send(...up(1, 1_500));
  assert.deepEqual(view.ran, ["trade"], "a slow press soon after one on the waiting button");
});

test("waiting keeps the verb; working and done say so; none of them trades", async (t) => {
  const view = await mount(t);
  await view.draw({ waiting: true });
  assert.deepEqual([view.button().textContent, view.button().getAttribute("aria-busy")], ["Buy PIP", "true"]);
  await view.press();
  await view.draw({ waiting: "Getting a price" });
  assert.deepEqual([view.button().textContent, view.said()], ["Buy PIP", "Getting a price"], "what it waits for is only read out");
  await view.draw({ working: "Buying PIP…", block: { reason: "Not enough SUI" } });
  assert.deepEqual([view.button().textContent, view.said()], ["Buying PIP…", "Buying PIP…"], "a trade under way outranks a stale reason");
  assert.equal(view.button().getAttribute("aria-busy"), "true");
  await view.press();
  await view.draw({ done: "Bought" });
  assert.deepEqual([view.button().textContent, view.said()], ["Bought", "Bought"]);
  await view.press();
  assert.deepEqual(view.ran, []);
  await view.draw({});
  view.pause();
  await view.press();
  assert.deepEqual(view.ran, ["trade"]);
});

test("the mouse carries the bolt only while a press buys", async (t) => {
  const page = await mount(t);
  const cursor = () => page.button().dataset.cursor;
  await page.draw({ buys: true });
  assert.equal(cursor(), "buy");
  await page.draw({ buys: true, block: { reason: "Use $5 minimum", fix: () => {} } });
  assert.equal(cursor(), undefined);
  await page.draw({ buys: true, working: "Buying…" });
  assert.equal(cursor(), undefined);
  await page.draw({});
  assert.equal(cursor(), undefined);
});
