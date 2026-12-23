import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Home's theses are drawn before their live figures come. A column that waits for its figure is as
 * tall as one that has it, or the first post pushes the others down when it lands. jsdom does no
 * layout, so the rule is asserted here.
 */
const CSS = readFileSync(new URL("./ThesisPost.module.css", import.meta.url), "utf8");

/** The rem length of `property` in a rule that ends with this selector. */
function rem(selector: string, property: string): number {
  const rules = CSS.split("}").filter((rule) => rule.includes(`\n${selector} {`)).join("\n");
  const found = new RegExp(`\\b${property}:\\s*([\\d.]+)rem`).exec(rules);
  assert.ok(found, `${selector} sets ${property} in rem`);
  return Number(found[1]);
}

test("an empty figure column of a thesis is as tall as its label and figure", () => {
  const filled = rem(".stat > small", "line-height") + rem(".stat > b", "line-height");
  assert.equal(rem(".stat", "min-block-size"), filled);
});
