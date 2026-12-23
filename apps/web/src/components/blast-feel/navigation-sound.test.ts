import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent, type TestElement } from "../../../test/fixtures/social/test-dom.ts";
import { FeelScope } from "./feel-scope.ts";
import { mountNavigationSounds, type NavigationSound } from "./navigation-sound.ts";

/** Moving around the page sounds by what changed on it: one test per thing a trader does. */

const { document } = installTestDom();

function screen(t: TestContext, html: string) {
  const page = document.createElement("main");
  page.innerHTML = html;
  document.body.appendChild(page);
  const sounds: NavigationSound[] = [];
  const looks: (() => void)[] = [];
  const later = (look: () => void) => looks.push(look);
  const scope = new FeelScope({
    setTimeout: later, clearTimeout: () => undefined, setInterval: () => 0, clearInterval: () => undefined,
    requestAnimationFrame: (look) => later(() => look(0)), cancelAnimationFrame: () => undefined,
  });
  const state = { on: true, now: 0 };
  const arrived = mountNavigationSounds({
    target: document as unknown as Document, document: document as unknown as Document, scope,
    now: () => state.now, on: () => state.on, play: (sound) => sounds.push(sound),
  });
  t.after(() => {
    scope.stop();
    page.remove();
  });
  const at = (selector: string) => page.querySelector(selector) as unknown as TestElement;
  /** The page answers with `change`; then every look after it runs. Returns what sounded. */
  const after = (from: TestElement, type: string, change: () => void = () => undefined, init: object = {}) => {
    const heard = sounds.length;
    state.now += 1_000;
    from.dispatchEvent(testEvent(type, init as never));
    change();
    for (const look of looks.splice(0)) look();
    return sounds.slice(heard);
  };
  return { page, at, after, arrived, sounds, state };
}

const MENU = `<button aria-expanded="false">More</button><a href="/vesting">Vesting</a><a href="#top">Top</a><input>`;

test("a panel that opens or closes sounds once, however it was pressed", (t) => {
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
  assert.deepEqual(after(button, "pointerdown"), []);
  assert.deepEqual(after(button, "click", open), ["open"]);
  assert.deepEqual(after(button, "click", close), ["close"]);
  assert.deepEqual(after(button, "keydown", open, { key: "Enter" }), ["open"]);
  assert.deepEqual(after(at("input"), "keydown", close, { key: "Escape" }), ["close"], "Esc in a field closes its panel");
});

test("a panel leaving with a motion has closed, and one swapped for another has opened", (t) => {
  const { page, at, after } = screen(t, `<button>Close</button><div role="dialog"><b aria-expanded="true"></b></div>`);
  assert.deepEqual(after(at("button"), "click", () => at('[role="dialog"]').setAttribute("data-closed", "")), ["close"]);
  assert.deepEqual(after(at("button"), "click", () => at('[role="dialog"]').remove()), [], "its end is not a second close");
  page.insertAdjacentHTML("beforeend", `<div role="menu"></div>`);
  const swap = () => {
    at('[role="menu"]').remove();
    page.insertAdjacentHTML("beforeend", `<div role="listbox"></div>`);
  };
  assert.deepEqual(after(at("button"), "click", swap), ["open"]);
});

test("a tab sounds when it changes, by a click or an arrow, and not when it was chosen already", (t) => {
  const { at, after } = screen(t, `<button role="tab" id="a" aria-selected="true"></button><button role="tab" id="b" aria-selected="false"></button><i></i>`);
  const choose = (on: string, off: string, extra = "") => () => {
    at(on).setAttribute("aria-selected", "true");
    at(off).setAttribute("aria-selected", "false");
    at("i").innerHTML = extra;
  };
  assert.deepEqual(after(at("#a"), "click"), []);
  assert.deepEqual(after(at("#b"), "click", choose("#b", "#a", `<b aria-expanded="true"></b>`)), ["tab"], "what is open inside it is not news");
  assert.deepEqual(after(at("#b"), "keydown", choose("#a", "#b"), { key: "ArrowLeft" }), ["tab"]);
});

test("another page sounds once: not for the menu its link was in, nor for a tab that is a page", (t) => {
  const { page, at, after, arrived, sounds, state } = screen(t, `${MENU}<div role="menu"></div><button role="radio" aria-checked="false"></button>`);
  assert.deepEqual(after(at('a[href="/vesting"]'), "click", () => at('[role="menu"]').remove()), []);
  arrived();
  assert.deepEqual(sounds, ["page"]);
  page.insertAdjacentHTML("beforeend", `<div role="menu"></div>`);
  assert.deepEqual(after(at('a[href="#top"]'), "click", () => at('[role="menu"]').remove()), ["close"], "a link that stays here closes its menu");
  assert.deepEqual(after(at('[role="radio"]'), "click", () => at('[role="radio"]').setAttribute("aria-checked", "true")), ["tab"]);
  state.now += 400;
  arrived();
  assert.equal(sounds.at(-1), "tab");
});

test("typing, a held key, a press that changes nothing, and the page changing by itself are silent", (t) => {
  const { page, at, after, state } = screen(t, MENU);
  const list = () => page.insertAdjacentHTML("beforeend", `<div role="listbox"></div>`);
  assert.deepEqual(after(at("input"), "keydown", list, { key: "a" }), []);
  assert.deepEqual(after(at("button"), "keydown", list, { key: "s", repeat: true }), []);
  assert.deepEqual(after(at("button"), "click"), []);
  assert.deepEqual(after(at("button"), "mousemove", list), []);
  assert.deepEqual(after(at("button"), "click"), [], "what opened by itself since the last press");
  state.on = false;
  assert.deepEqual(after(at("button"), "click", list), [], "off");
});
