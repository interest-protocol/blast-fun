import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

import { EARLY_SEARCH_SCRIPT } from "./early-search.ts";

/** The server's page before its code: what each press leaves for Search to find. */
function pageBeforeCode() {
  const { window } = new JSDOM(`<button data-opens-search><svg></svg></button><button id="other"></button>`, { runScripts: "outside-only" });
  window.eval(EARLY_SEARCH_SCRIPT);
  const press = (selector: string) => window.document.querySelector(selector)!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const on = (type: string) => window.dispatchEvent(new window.Event(type));
  return { on, window, press, take: () => (window as unknown as Window).__blastEarlySearch!(), again: () => window.eval(EARLY_SEARCH_SCRIPT) };
}

test("a press on Search ahead of the page's code is kept, once", () => {
  const { press, take, again } = pageBeforeCode();
  press("svg");
  again();
  assert.equal(take(), true);
  assert.equal(take(), false);
  press("svg");
  assert.equal(take(), false, "from then on Search hears its own presses");
});

test("a later press on anything else forgets it", () => {
  const { press, take } = pageBeforeCode();
  press("svg");
  press("#other");
  assert.equal(take(), false);
});

for (const later of ["keydown", "popstate"]) test(`a ${later} after it forgets it`, () => {
  const { press, on, take } = pageBeforeCode();
  press("svg");
  on(later);
  assert.equal(take(), false);
});

test("five seconds forget it", () => {
  for (const [waited, kept] of [[4_900, true], [5_000, false]] as const) {
    const { press, window, take } = pageBeforeCode();
    let now = 1_000_000;
    (window as unknown as { Date: { now: () => number } }).Date.now = () => now;
    press("svg");
    now += waited;
    assert.equal(take(), kept, `${waited} ms later`);
  }
});
