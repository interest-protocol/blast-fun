import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

import { EARLY_SEARCH_SCRIPT } from "./early-search.ts";

/** The server's page before its code: what each press leaves for Search to find. */
function pageBeforeCode() {
  const { window } = new JSDOM(`<button data-opens-search><svg></svg></button><button id="other"></button>`, { runScripts: "outside-only" });
  window.eval(EARLY_SEARCH_SCRIPT);
  const press = (selector: string) => window.document.querySelector(selector)!.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  return { press, take: () => (window as unknown as Window).__blastEarlySearch!(), again: () => window.eval(EARLY_SEARCH_SCRIPT) };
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
