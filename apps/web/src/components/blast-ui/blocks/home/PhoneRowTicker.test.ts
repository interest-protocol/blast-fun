import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * The two figures on a phone row that are allowed to shrink, as the cascade actually resolves them.
 *
 * Each line of the row is a flex box, and the ported rules clear `min-width` on one item per line
 * so the line can narrow. That item then becomes the only one able to give, and it gives
 * everything. On the first line it was the ticker: a 320px screen drew a row with a HOT pill, a
 * verified tick and a price above a coin nobody could name. On the second it was the price, which
 * beside an age of "1,284h" — holding its `min-width:auto` width — rendered at zero.
 *
 * A floor is only worth as much as its specificity. Written as a bare `.lr-tk` it is (0,1,0) and
 * loses to the ported `.lr-l1>.lr-tk` at (0,2,0) wherever it sits in the file, and a dead rule
 * looks exactly like a live one in a diff. So these do not grep for a floor; they work out which
 * declaration the browser would pick and assert the winner is a real width. `kit.css` is generated
 * from the board, so a regression arrives through `port-kit.py`, where nothing else would catch it.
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

type Declaration = { selector: string; value: string };

/** Every `min-width` the stylesheet declares for elements this selector ending matches. */
function minWidths(ending: RegExp): readonly Declaration[] {
  const found: Declaration[] = [];
  for (const [, selectors, body] of CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const width = body.match(/(?:^|;)\s*min-width\s*:\s*([^;]+)/);
    if (!width) continue;
    for (const selector of selectors.split(",")) {
      if (ending.test(selector.trim())) found.push({ selector: selector.trim(), value: width[1].trim() });
    }
  }
  return found;
}

/** The declaration the cascade picks: highest specificity, latest on a tie. */
function winner(rules: readonly Declaration[]): Declaration {
  let best = rules[0];
  for (const rule of rules.slice(1)) {
    if (beats(specificity(rule.selector), specificity(best.selector))) best = rule;
  }
  return best;
}

function assertHasFloor(rules: readonly Declaration[], what: string): void {
  assert.ok(rules.length > 0, `kit.css declares no min-width for ${what} at all`);
  const won = winner(rules);
  const declared = rules.map((rule) => `${rule.selector} -> ${rule.value}`).join(", ");
  assert.notEqual(
    won.value,
    "0",
    `the winning min-width for ${what} is 0, from "${won.selector}", so it can shrink away entirely ` +
      `while the fixed-width items beside it keep their room. A floor must sit on a selector at least ` +
      `as specific as that one. Declared: ${declared}`,
  );
  assert.match(won.value, /^[\d.]+rem$/, `expected the floor for ${what} to be a rem width, got "${won.value}"`);
}

test("the phone row's ticker keeps a floor the cascade actually applies", () => {
  assertHasFloor(minWidths(/\.lr-tk$/), "the row's ticker");
});

test("the price on the row's second line keeps a floor too", () => {
  assertHasFloor(minWidths(/\.lr-l2>\.num:first-child$/), "the second line's price");
});
