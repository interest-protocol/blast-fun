import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { transform, type Selector } from "lightningcss";

const SRC = fileURLToPath(new URL("../", import.meta.url));

/** A class, an id or an attribute, also inside `:is()`, `:where()` or CSS modules' `:global()`. */
const named = (part: Selector[number]): boolean =>
  ["class", "id", "attribute"].includes(part.type) || Object.values(part).some((inner) =>
    Array.isArray(inner) && inner.flat().some((each: unknown) => typeof each === "object" && each !== null && "type" in each && named(each as Selector[number])));

/** The rules whose `+` or `~` follows a bare tag, `*` or state, as `li + li` does. */
function bareSiblings(filename: string, code: Uint8Array): number {
  let bare = 0;
  transform({
    filename, code, cssModules: filename.endsWith(".module.css"),
    visitor: {
      Selector(selector) {
        selector.forEach((part, index) => {
          if (part.type !== "combinator" || (part.value !== "next-sibling" && part.value !== "later-sibling") || index === 0) return;
          const before = selector.slice(0, index);
          if (!before.slice(before.findLastIndex((each) => each.type === "combinator") + 1).some(named)) bare += 1;
        });
      },
    },
  });
  return bare;
}

/**
 * Chrome keeps such a rule for the whole page: any element that then comes or goes before another one, anywhere, has
 * everything inside its parent styled again. On 2026-12-25 five of them made one Home row changing place cost 80 ms
 * instead of 8, and the end of its lists going away 350 ms instead of 5.
 * Write `li:not(:first-child)` for `li + li`, or name what comes first by its class.
 */
test("no rule finds an element by a nameless one before it", () => {
  assert.equal(bareSiblings("example.css", Buffer.from("li + li, .a > * ~ .b, b:hover + i {} .a + *, .a > :is(.b) ~ b, p > li:not(:first-child) {}")), 3);
  const sheets = globSync("**/*.css", { cwd: SRC });
  assert.ok(sheets.length > 100);
  assert.deepEqual(sheets.filter((sheet) => bareSiblings(sheet, readFileSync(SRC + sheet)) > 0), []);
});
