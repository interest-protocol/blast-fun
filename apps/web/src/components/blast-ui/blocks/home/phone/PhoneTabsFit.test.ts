import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * The lane tabs keep their words, as the generated sheet declares it.
 *
 * Four words want 244px and a 320px screen gives the strip 200, with every tab already at its 44px
 * touch minimum. While the buttons could flex, the strip met that shortfall by shrinking them below
 * their own text: "Launches" drawn in 54px, "Following" in 54px, each word cut. Now the buttons
 * hold their natural width and the strip scrolls instead.
 *
 * Both halves are needed and neither shows up in a rendered test — jsdom does no layout, so a DOM
 * test cannot see a clipped word. They are asserted here against `kit.css`, which is generated from
 * the board, so a regression would otherwise arrive silently through `port-kit.py`.
 */
const CSS = readFileSync(new URL("../../../kit/kit.css", import.meta.url), "utf8");

/** The declarations of one rule, by the exact selector the board writes. */
function body(selector: string): string {
  const found = [...CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(",").some((one) => one.trim() === `[data-blast-ui] ${selector}`))
    .map(([, , declarations]) => declarations);
  assert.ok(found.length > 0, `kit.css has no rule for "${selector}"`);
  return found.join(";");
}

test("a lane tab is never shrunk below its own word", () => {
  const button = body(".mn-tabs>button");
  assert.match(
    button,
    /flex:0 0 auto/,
    `the lane tabs may flex, so the strip meets a shortfall by shrinking them below their text and ` +
      `the words are cut. Declarations: ${button}`,
  );
});

test("the lane strip scrolls sideways when the words do not fit", () => {
  const strip = body(".mn-tabs");
  assert.match(
    strip,
    /overflow-x:(auto|scroll)/,
    `the lane strip does not scroll, so tabs that do not fit are unreachable now the buttons hold ` +
      `their width. Declarations: ${strip}`,
  );
});
