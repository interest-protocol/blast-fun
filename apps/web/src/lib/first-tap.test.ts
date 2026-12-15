import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";

import { installTestDom, testEvent } from "../../test/fixtures/social/test-dom.ts";
import { connectFirstTap, endFirstTap, watchFirstTap } from "./first-tap.ts";

installTestDom();
let link: HTMLAnchorElement;
let opened: string[];
let disconnect: (() => void) | undefined;

function connect() {
  disconnect = connectFirstTap(href => opened.push(href));
}

beforeEach(() => {
  history.replaceState(null, "", "/");
  document.body.innerHTML = `<div data-phone-home><div data-list-lane="new">
    <a data-early-coin="ABC" data-early-name="Alpha" data-early-price="0.05" href="/coin/abc"><span>ABC</span></a>
    <button>Quick buy</button>
  </div></div>`;
  link = document.querySelector("a")!;
  opened = [];
  watchFirstTap(() => {});
});

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  disconnect?.();
  endFirstTap();
});

function press(element: Element = link, options = {}) {
  const event = testEvent("pointerdown", { pointerType: "touch", isPrimary: true, ...options });
  element.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
}

function click(element: Element = link, options = {}) {
  const event = testEvent("click", { detail: 1, ...options });
  // Keep jsdom from following a link left to the browser.
  let passed = false;
  const observe = (e: Event) => { passed = !e.defaultPrevented; e.preventDefault(); };
  document.addEventListener("click", observe);
  element.dispatchEvent(event);
  document.removeEventListener("click", observe);
  return passed;
}

test("a touch on the server-rendered picture opens the selected coin once when the shell connects", async () => {
  const picture = link.querySelector("span")!;
  press(picture);
  assert.equal(click(picture), false);
  assert.deepEqual(opened, []);
  connect();
  await Promise.resolve();
  assert.deepEqual(opened, ["/coin/abc"]);
  press();
  assert.equal(click(), true);
  assert.equal(opened.length, 1);
});

test("connected shell opens an early tap without another document navigation", () => {
  connect();
  press();
  assert.equal(click(), false);
  assert.equal(opened.length, 1);
});

test("scroll cancellation, modified, keyboard, mouse and secondary input keep native handling", () => {
  connect();
  press();
  link.dispatchEvent(testEvent("pointercancel"));
  assert.equal(click(), true);
  for (const options of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { detail: 0 }, { button: 1 }]) {
    press();
    assert.equal(click(link, options), true);
  }
  for (const options of [{ isPrimary: false }, { pointerType: "mouse" }, { pointerType: "pen" }]) {
    press(link, options);
    assert.equal(click(), true);
  }
  assert.deepEqual(opened, []);
});

test("never take over quick buy, an inactive lane, or a link whose destination changed", () => {
  connect();
  const button = document.querySelector("button")!;
  press(button);
  assert.equal(click(button), true);
  for (const [key, value] of [["inert", ""], ["download", ""], ["target", "_blank"], ["aria-disabled", "true"]] as const) {
    link.setAttribute(key, value);
    press();
    assert.equal(click(), true);
    link.removeAttribute(key);
  }
  press();
  link.href = "/coin/changed";
  assert.equal(click(), true);
  endFirstTap();
  press();
  assert.equal(click(), true);
  assert.deepEqual(opened, []);
});

for (const type of ["pagehide", "popstate", "pointerdown", "keydown"]) {
  test(`a queued tap cannot navigate after ${type}`, async () => {
    press();
    assert.equal(click(), false);
    window.dispatchEvent(testEvent(type));
    connect();
    await Promise.resolve();
    assert.deepEqual(opened, []);
  });
}

test("a scrolled board leaves its next tap and history capture to the list", () => {
  connect();
  document.dispatchEvent(testEvent("scroll"));
  press();
  assert.equal(click(), true);
  assert.deepEqual(opened, []);
});

test("a slow shell can claim the tap once while the preview is still visible", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  endFirstTap();
  let visible = false;
  watchFirstTap((_, signal) => {
    visible = true;
    signal.addEventListener("abort", () => { visible = false; });
  });
  press();
  assert.equal(click(), false);
  t.mock.timers.tick(3500);
  assert.equal(visible, true);
  connect();
  await Promise.resolve();
  t.mock.timers.tick(5000);
  assert.equal(visible, true);
  t.mock.timers.tick(7000);
  assert.deepEqual(opened, ["/coin/abc"]);
  assert.equal(visible, false);
});
