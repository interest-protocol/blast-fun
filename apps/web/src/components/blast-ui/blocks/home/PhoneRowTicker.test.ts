import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * The ticker on a phone row, as the cascade actually resolves it.
 *
 * The row's line is a flex box whose ported rule sets `min-width:0` on the ticker so the line can
 * shrink. That is what let a 320px screen draw a row with a HOT pill, a verified tick and a price
 * above a coin nobody could name: the ticker was the only thing on the line allowed to give, so it
 * gave everything and rendered at zero width.
 *
 * The floor that stops it is only worth as much as its specificity. Written as `.lr-tk` it is
 * (0,1,0) and loses to the ported `.lr-l1>.lr-tk` at (0,2,0) no matter where it sits in the file,
 * and a dead rule looks exactly like a live one in a diff. So this does not grep for the floor; it
 * works out which declaration the browser would pick and asserts that the winner is a real width.
 * `kit.css` is generated from the board, so a regression here arrives through `port-kit.py`,
 * where nothing else would catch it.
 */
const CSS = readFileSync(new URL("../../kit/kit.css", import.meta.url), "utf8");

/** (ids, classes/attributes/pseudo-classes, elements), compared as CSS compares it. */
function specificity(selector: string): readonly [number, number, number] {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
  const classes = selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g)?.length ?? 0;
  const elements = selector.match(/(^|[\s>+~])[a-z][\w-]*/gi)?.length ?? 0;
  return [ids, classes, elements];
}

function beats(a: readonly [number, number, number], b: readonly [number, number, number]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true; // equal specificity: the later rule wins, and these are read in order.
}

/** Every `min-width` the stylesheet declares for the phone row's ticker, in source order. */
function tickerMinWidths(): readonly { selector: string; value: string }[] {
  const found: { selector: string; value: string }[] = [];
  for (const [, selectors, body] of CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const width = body.match(/(?:^|;)\s*min-width\s*:\s*([^;]+)/);
    if (!width) continue;
    for (const selector of selectors.split(",")) {
      if (/\.lr-tk\s*$/.test(selector.trim())) found.push({ selector: selector.trim(), value: width[1].trim() });
    }
  }
  return found;
}

test("the phone row's ticker keeps a floor the cascade actually applies", () => {
  const rules = tickerMinWidths();
  assert.ok(rules.length > 0, "kit.css declares no min-width for .lr-tk at all");

  let winner = rules[0];
  for (const rule of rules.slice(1)) {
    if (beats(specificity(rule.selector), specificity(winner.selector))) winner = rule;
  }

  assert.notEqual(
    winner.value,
    "0",
    `the winning min-width for the ticker is 0, from "${winner.selector}": the ticker can collapse to nothing. ` +
      `A floor must sit on a selector at least as specific as that one. Declared: ${rules.map((r) => `${r.selector} -> ${r.value}`).join(", ")}`,
  );
  assert.match(winner.value, /^[\d.]+rem$/, `expected the ticker's floor to be a rem width, got "${winner.value}"`);
});
