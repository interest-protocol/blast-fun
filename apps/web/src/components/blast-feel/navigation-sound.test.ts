import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent, type TestElement } from "../../../test/fixtures/social/test-dom.ts";
import { FeelScope } from "./feel-scope.ts";
import { mountNavigationSounds, type NavigationSound } from "./navigation-sound.ts";

/** Moving around the page sounds by what changed on it: one test per thing a trader does. */

const { document, window } = installTestDom();

/** jsdom calls every event the page's own; what these tests send is the reader's, and `click()` stays the page's. */
const byHand = new WeakSet<Event>();
const heard = new Map<EventListenerOrEventListenerObject, EventListener>();
const target = {
  addEventListener: (type: string, listener: EventListener, options: AddEventListenerOptions) => {
    const hear = (event: Event) => listener(byHand.has(event) ? new Proxy(event, { get: (real, key) => key === "isTrusted" || Reflect.get(real, key) }) : event);
    heard.set(listener, hear);
    document.addEventListener(type, hear as never, options as never);
  },
  removeEventListener: (type: string, listener: EventListener, options: AddEventListenerOptions) => {
    document.removeEventListener(type, heard.get(listener) as never, options as never);
  },
} as unknown as Document;

function screen(t: TestContext, html: string) {
  const page = document.createElement("main");
  page.innerHTML = html;
  document.body.appendChild(page);
  const sounds: NavigationSound[] = [];
  const frames: (() => void)[] = [];
  const timers = new Map<number, Readonly<{ due: number; run: () => void }>>();
  const state = { on: true, now: 0 };
  let ids = 0;
  const scope = new FeelScope({
    setTimeout: (run, ms) => {
      timers.set(++ids, { due: state.now + ms, run });
      return ids;
    },
    clearTimeout: (id) => timers.delete(id), setInterval: () => 0, clearInterval: () => undefined,
    requestAnimationFrame: (frame) => frames.push(() => frame(0)), cancelAnimationFrame: () => undefined,
  });
  /** `ms` go by, a frame every 10 of them. */
  const wait = async (ms: number) => {
    for (const end = state.now + ms; state.now < end; state.now += 10) {
      await settled();
      for (const frame of frames.splice(0)) frame();
      for (const [id, { due, run }] of timers) if (due <= state.now && timers.delete(id)) run();
    }
  };
  const { page: arrived, dispose } = mountNavigationSounds({
    target, document: document as unknown as Document, scope,
    now: () => state.now, on: () => state.on, play: (sound) => sounds.push(sound),
  });
  t.after(() => {
    dispose();
    scope.stop();
    page.remove();
  });
  const at = (selector: string) => page.querySelector(selector) as unknown as TestElement;
  const send = (from: TestElement, type: string, init: object = {}) => {
    const event = testEvent(type, init as never);
    byHand.add(event);
    from.dispatchEvent(event);
  };
  /** The page answers with `change` 40 ms after the event; then nothing happens for a second. Returns what sounded. */
  const after = async (from: TestElement, type: string, change: () => void = () => undefined, init: object = {}) => {
    const heard = sounds.length;
    if (type === "click") for (const before of ["pointerdown", "pointerup"]) send(from, before);
    send(from, type, init);
    await wait(40);
    change();
    await wait(1_000);
    return sounds.slice(heard);
  };
  return { page, at, after, arrived, send, sounds, state, wait };
}

/** The page tells of its changes before anything else runs. */
const settled = () => new Promise<void>((resolve) => { queueMicrotask(resolve); });

const MENU = `<button aria-expanded="false">More</button><a href="/vesting">Vesting</a><a href="#top">Top</a><input>`;

test("a panel that opens or closes sounds once, however it was pressed", async (t) => {
  const { page, at, after } = screen(t, MENU);
  const button = at("button");
  const open = () => {
    button.setAttribute("aria-expanded", "true");
    page.insertAdjacentHTML("beforeend", `<div role="menu"></div>`);
  };
  const close = () => {
    button.setAttribute("aria-expanded", "false");
    at('[role="menu"]').remove();
  };
  assert.deepEqual(await after(button, "pointerdown"), []);
  assert.deepEqual(await after(button, "click", open), ["open"]);
  assert.deepEqual(await after(button, "click", close), ["close"]);
  assert.deepEqual(await after(button, "keydown", open, { key: "Enter" }), ["open"]);
  assert.deepEqual(await after(at("input"), "keydown", close, { key: "Escape" }), ["close"], "Esc in a field closes its panel");
});

test("a panel leaving with a motion has closed, and one swapped for another has opened", async (t) => {
  const { page, at, after } = screen(t, `<button>Close</button><div role="dialog"><b aria-expanded="true"></b></div>`);
  assert.deepEqual(await after(at("button"), "click", () => at('[role="dialog"]').setAttribute("data-closed", "")), ["close"]);
  assert.deepEqual(await after(at("button"), "click", () => at('[role="dialog"]').remove()), [], "its end is not a second close");
  page.insertAdjacentHTML("beforeend", `<div role="menu"></div>`);
  const swap = () => {
    at('[role="menu"]').remove();
    page.insertAdjacentHTML("beforeend", `<div role="listbox"></div>`);
  };
  assert.deepEqual(await after(at("button"), "click", swap), ["open"]);
});

test("a tab sounds when it changes, by a click or an arrow, and not when it was chosen already", async (t) => {
  const { at, after } = screen(t, `<button role="tab" id="a" aria-selected="true"></button><button role="tab" id="b" aria-selected="false"></button><i></i>`);
  const choose = (on: string, off: string, extra = "") => () => {
    at(on).setAttribute("aria-selected", "true");
    at(off).setAttribute("aria-selected", "false");
    at("i").innerHTML = extra;
  };
  assert.deepEqual(await after(at("#a"), "click"), []);
  assert.deepEqual(await after(at("#b"), "click", choose("#b", "#a", `<b aria-expanded="true"></b>`)), ["tab"], "what is open inside it is not news");
  assert.deepEqual(await after(at("#b"), "keydown", choose("#a", "#b"), { key: "ArrowLeft" }), ["tab"]);
});

test("another page sounds once: not for the menu its link was in, nor for a tab that is a page", async (t) => {
  const { page, at, after, arrived, sounds, state } = screen(t, `${MENU}<div role="menu"></div><button role="radio" aria-checked="false"></button>`);
  assert.deepEqual(await after(at('a[href="/vesting"]'), "click", () => at('[role="menu"]').remove()), []);
  arrived();
  assert.deepEqual(sounds, ["page"]);
  page.insertAdjacentHTML("beforeend", `<div role="menu"></div>`);
  assert.deepEqual(await after(at('a[href="#top"]'), "click", () => at('[role="menu"]').remove()), ["close"], "a link that stays here closes its menu");
  assert.deepEqual(await after(at('[role="radio"]'), "click", () => at('[role="radio"]').setAttribute("aria-checked", "true")), ["tab"]);
  state.now += 400;
  arrived();
  assert.equal(sounds.at(-1), "tab");
});

test("typing, a held key, a press that changes nothing, and the page changing by itself are silent", async (t) => {
  const { page, at, after, send, sounds, state, wait } = screen(t, MENU);
  const list = () => page.insertAdjacentHTML("beforeend", `<div role="listbox"></div>`);
  assert.deepEqual(await after(at("input"), "keydown", list, { key: "a" }), []);
  assert.deepEqual(await after(at("button"), "keydown", list, { key: "s", repeat: true }), []);
  assert.deepEqual(await after(at("button"), "click"), []);
  assert.deepEqual(await after(at("button"), "mousemove", list), []);
  send(at("button"), "click");
  list();
  await wait(1_000);
  assert.deepEqual(sounds, [], "a click by the page's own code");
  assert.deepEqual(await after(at("a"), "keydown", list, { key: "Shift" }), [], "a key that does nothing by itself");
  assert.deepEqual(await after(at("button"), "click"), [], "what opened by itself since the last press");
  state.on = false;
  assert.deepEqual(await after(at("button"), "click", list), [], "off");
});

test("one press makes one sound: a menu that shuts under the finger makes way for the panel the click opens", async (t) => {
  const { page, at, after, send, sounds, wait } = screen(t, `<button></button><div role="menu"></div>`);
  send(at("button"), "pointerdown");
  at('[role="menu"]').remove();
  await wait(40);
  assert.deepEqual(sounds, [], "the finger is still down");
  send(at("button"), "pointerup");
  send(at("button"), "click");
  page.insertAdjacentHTML("beforeend", `<div role="dialog"></div>`);
  await wait(1_000);
  assert.deepEqual(sounds, ["open"]);
  send(at("button"), "pointerdown");
  at('[role="dialog"]').remove();
  await wait(100);
  assert.deepEqual(await after(at("button"), "pointerup"), ["close"], "nothing else opened");
});

test("a new screen that brings its own tabs sounds like a tab, and the same tabs drawn again do not", async (t) => {
  const { page, at, after } = screen(t, "");
  const draw = (chosen: string) => {
    page.innerHTML = `<section><div role="tablist" aria-label="Feed">${["a", "b", "c"].map((id) => `<button id="${id}" role="tab" aria-selected="${id === chosen}"></button>`).join("")}</div></section>`;
  };
  draw("a");
  assert.deepEqual(await after(at("#b"), "click", () => draw("b")), ["tab"]);
  assert.deepEqual(await after(at("#b"), "keydown", () => draw("c"), { key: "ArrowRight" }), ["tab"]);
  assert.deepEqual(await after(at("#c"), "click", () => draw("c")), []);
  const links = (chosen: string) => {
    page.innerHTML = `<nav aria-label="Competitions">${["now", "past"].map((id) => `<a href="?period=${id}" id="${id}" ${id === chosen ? 'aria-current="page"' : ""}></a>`).join("")}</nav>`;
  };
  links("now");
  assert.deepEqual(await after(at("#past"), "click", () => links("past")), ["tab"]);
});

test("a fold, a full screen and a segment that is a link sound like the ones we build ourselves", async (t) => {
  const { at, after } = screen(t, `<details><summary></summary></details><dialog></dialog><button></button>
    <nav><a href="?past=0" aria-current="page"></a><a href="?past=1"></a></nav>`);
  for (const part of ["details", "dialog"]) {
    assert.deepEqual(await after(at("button"), "click", () => at(part).setAttribute("open", "")), ["open"], part);
    assert.deepEqual(await after(at("button"), "click", () => at(part).removeAttribute("open")), ["close"], part);
  }
  assert.deepEqual(await after(at("button"), "click", () => {
    at("details").setAttribute("open", "");
    at("summary").setAttribute("aria-expanded", "true");
  }), ["open"]);
  assert.deepEqual(await after(at("button"), "click", () => at("summary").removeAttribute("aria-expanded")), [], "its motion ends");
  assert.deepEqual(await after(at("button"), "click", () => {
    at("details").removeAttribute("open");
    at("details").setAttribute("open", "");
    at("summary").setAttribute("aria-expanded", "false");
  }), ["close"], "still open while it moves");
  assert.deepEqual(await after(at('[href="?past=1"]'), "click", () => {
    at('[href="?past=0"]').removeAttribute("aria-current");
    at('[href="?past=1"]').setAttribute("aria-current", "page");
  }), ["tab"]);
});

test("a second press is on its own: its page sounds right after the segment before it", async (t) => {
  const { at, arrived, send, sounds, wait } = screen(t, `<button role="radio" aria-checked="false"></button><i></i>`);
  send(at("i"), "keydown", { key: "g" });
  at("button").setAttribute("aria-checked", "true");
  await wait(450);
  send(at("i"), "keydown", { key: "r" });
  await wait(100);
  arrived();
  assert.deepEqual(sounds, ["tab", "page"]);
});

test("a letter typed or pasted right after the press on the field ends that press", async (t) => {
  const { at, after, send, sounds, wait } = screen(t, `<label><input></label><b></b>`);
  const field = at("input");
  for (const [type, init] of [["keydown", { key: "a" }], ["input", { inputType: "insertFromPaste" }]] as const) {
    at("b").setAttribute("aria-expanded", "true");
    send(field, "pointerdown");
    send(field, "click");
    await wait(40);
    await after(field, type, () => at("b").setAttribute("aria-expanded", "false"), init);
  }
  assert.deepEqual(sounds, []);
});

test("in Blast mode a press on a coin leaves the sound to its trade, whatever shuts or opens with it", async (t) => {
  const { page, at, after, arrived, send, sounds, wait } = screen(t, `<div data-buy-mode-coin="buys"><b></b></div><button></button>`);
  const shut = () => {
    page.insertAdjacentHTML("beforeend", `<div role="menu"></div>`);
    return () => at('[role="menu"]').remove();
  };
  document.documentElement.setAttribute("data-buy-mode", "");
  t.after(() => document.documentElement.removeAttribute("data-buy-mode"));
  for (const button of [0, 2]) {
    const close = shut();
    for (const type of ["pointerdown", "pointerup", button ? "contextmenu" : "click"]) send(at("b"), type, { button });
    close();
    await wait(1_000);
    arrived();
  }
  assert.deepEqual(sounds, []);
  assert.deepEqual(await after(at("button"), "click", shut()), ["close"], "a press beside the coins");
});

test("a press looks through nothing, and the page is watched no longer than the press lasts", async (t) => {
  const { page, at, send, wait } = screen(t, "<button><i></i></button>".repeat(50));
  const pressed = at("i");
  const looks = [document, window.Element.prototype].flatMap((from) =>
    (["querySelector", "querySelectorAll"] as const).map((name) => t.mock.method(from as unknown as Document, name)));
  const watching = t.mock.method(document.defaultView!.MutationObserver.prototype, "observe");
  const ended = t.mock.method(document.defaultView!.MutationObserver.prototype, "disconnect");
  for (const type of ["pointerdown", "pointerup", "click"]) send(pressed, type);
  await wait(40);
  page.append(...[...page.children].reverse());
  const before = ended.mock.callCount();
  await wait(1_000);
  assert.deepEqual([looks.map(({ mock }) => mock.callCount()), watching.mock.callCount() > 0, ended.mock.callCount() - before], [[0, 0, 0, 0], true, 1]);
});

test("what opens by itself soon after a press is silent: on the page, beside a control, or by the page's own click", async (t) => {
  const { page, at, after, send, sounds, wait } = screen(t, `<p></p><button></button><input><details><summary></summary></details>`);
  const dialog = () => page.insertAdjacentHTML("beforeend", `<div role="dialog"></div>`);
  assert.deepEqual(await after(at("p"), "click", dialog), [], "nothing was pressed");
  assert.deepEqual(await after(at("input"), "click", () => at('[role="dialog"]').remove()), [], "an answer to what was typed before");
  dialog();
  send(at("p"), "pointerdown");
  at('[role="dialog"]').setAttribute("data-closed", "");
  await wait(20);
  assert.deepEqual(await after(at("p"), "pointerup"), ["close"], "a press beside a panel shuts it at once");
  assert.deepEqual(await after(at("button"), "click", () => at("summary").click()), []);
  assert.equal((at("details") as HTMLDetailsElement).open, true);
  send(at("p"), "keydown", { key: "p" });
  at("button").click();
  at("button").setAttribute("aria-expanded", "true");
  await wait(1_000);
  assert.deepEqual(sounds, ["close", "open"], "a key that presses a button for the reader");
});

test("a link that opens a panel over this page sounds like the panel", async (t) => {
  const { page, at, after } = screen(t, `<a href="/sign-in">Sign in</a>`);
  assert.deepEqual(await after(at("a"), "click", () => page.insertAdjacentHTML("beforeend", `<div role="dialog"></div>`)), ["open"]);
});

test("the browser's Back sounds like a page, also right after a menu", async (t) => {
  const { at, after, arrived, sounds, wait } = screen(t, MENU);
  const back = () => window.dispatchEvent(new window.Event("popstate"));
  await after(at("button"), "click", () => at("button").setAttribute("aria-expanded", "true"));
  back();
  arrived();
  assert.deepEqual(sounds, ["open", "page"]);
  await wait(1_000);
  await after(at("button"), "click", () => {
    at("button").setAttribute("aria-expanded", "false");
    back();
  });
  arrived();
  assert.deepEqual(sounds, ["open", "page", "close"], "a panel whose own button goes back is one press");
});

test("what a search finds comes and goes inside its panel without a sound; its panel does not", async (t) => {
  const { page, at, after } = screen(t, `<div data-base-ui-portal><section role="dialog"><input aria-expanded="true"><button></button><i><b role="listbox"></b></i></section></div>`);
  const found = () => {
    at("input").setAttribute("aria-expanded", "false");
    at("i").replaceChildren();
  };
  assert.deepEqual(await after(at("button"), "click", found), []);
  assert.deepEqual(await after(at("button"), "click", () => at("section").insertAdjacentHTML("beforeend", `<div data-base-ui-portal><p><b role="menu"></b></p></div>`)), ["open"], "a menu over it");
  assert.deepEqual(await after(at("button"), "click", () => page.replaceChildren()), ["close"]);
});

test("a fold whose end a key brings forward has made its sound already", async (t) => {
  const { at, after } = screen(t, `<details open><summary></summary></details><i></i>`);
  at("summary").addEventListener("click", (event) => event.preventDefault());
  assert.deepEqual(await after(at("summary"), "click", () => at("summary").setAttribute("aria-expanded", "false")), ["close"]);
  assert.deepEqual(await after(at("i"), "keydown", () => {
    at("details").removeAttribute("open");
    at("summary").removeAttribute("aria-expanded");
  }, { key: "j" }), []);
  at("details").setAttribute("open", "");
  assert.deepEqual(await after(at("summary"), "click", () => at("details").removeAttribute("open")), ["close"], "with no motion");
});
