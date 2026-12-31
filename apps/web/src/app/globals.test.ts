import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the global button minimum has zero specificity, so Blast UI controls keep their size in any stylesheet order", () => {
  const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /:where\(button\)\s*\{[^}]*min-height: 2\.75rem/);
  assert.doesNotMatch(css, /(^|\})\s*button\s*\{/);
});
