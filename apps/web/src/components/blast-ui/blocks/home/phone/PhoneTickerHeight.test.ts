import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Every state of the ticker slot is the same height, so the tabs under it never move: the trade
 * pill, the coins moving now, the "Launch a coin" cue and the empty line before the board answers.
 *
 * The slot's height is the kit's `.tk-hit` minimum (44px). A block size on `.quiet` would sit on
 * that same element at the same specificity and, loading after kit.css, win: the row shortened by
 * 8px whenever the slot went quiet, and the tabs jumped twice on every board. jsdom does no layout,
 * so a rendered test cannot see it; the rule is asserted here instead.
 */
const CSS = readFileSync(new URL("./PhoneTicker.module.css", import.meta.url), "utf8");
const KIT = readFileSync(new URL("../../../kit/kit.css", import.meta.url), "utf8");

/** The declarations of the one rule with this exact selector, minified sheet or not. */
function body(css: string, selector: string): string {
  const start = [`${selector} {`, `${selector}{`].map((head) => css.indexOf(head)).find((at) => at !== -1);
  assert.notEqual(start, undefined, `no rule for ${selector}`);
  return css.slice(start!, css.indexOf("}", start!));
}

test("the quiet slot sets no height of its own, so the kit's 44px holds", () => {
  assert.match(body(KIT, ".tk-hit"), /min-height:\s*44px/, "the kit still sizes the slot");
  assert.doesNotMatch(body(CSS, "[data-blast-ui] .quiet"), /(min-)?(block-size|height)/);
});

test("a link in the quiet slot is a 44px touch target", () => {
  for (const selector of ["[data-blast-ui] .mover", "[data-blast-ui] .start"]) {
    assert.match(body(CSS, selector), /min-block-size:\s*44px/, selector);
  }
});
