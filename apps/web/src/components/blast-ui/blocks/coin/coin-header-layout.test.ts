import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const css = postcss.parse(readFileSync(new URL("./bonding-coin.module.css", import.meta.url), "utf8"));

/** On 2026-12-22 the last trade shared the tablet's one line with the figures and broke a letter per line, 252px tall. */
test("no width forces the last trade and the position onto the figures' line", () => {
  const forced: string[] = [];
  css.walkRules(/\.headerPrice \.marketPrice$/, (rule) => {
    rule.walkDecls("flex-wrap", ({ value }) => { if (value === "nowrap") forced.push(rule.selector); });
  });
  assert.deepEqual(forced, []);
});

/** A card that hides its overflow is a scroller, so the action inside it stops sticking above the bottom bar. */
test("the trade card clips, so Buy sticks above the bottom bar on a short window", () => {
  const values = (selector: string, prop: string): string[] => {
    const found: string[] = [];
    css.walkRules(selector, (rule) => rule.walkDecls(prop, ({ value }) => { found.push(value); }));
    return found;
  };
  assert.deepEqual(values(".pinZone > .card", "overflow"), ["clip"]);
  assert.match(values(".pinZone [data-trade-action]", "bottom").join(), /--shell-dock-clearance/);
});
