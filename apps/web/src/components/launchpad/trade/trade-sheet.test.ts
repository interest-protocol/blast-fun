import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The heaviest rule for the margin under a sheet's last box, as its count of classes, attributes and pseudo-classes. */
function marginWeight(source: string, selector: RegExp, margin = /margin-(?:bottom|block-end):/): number {
  const weights = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, name = "", body = ""]) => selector.test(name) && margin.test(body))
    .map(([, name = ""]) => name.replaceAll(":has", "").match(/[.:[]/g)!.length);
  return Math.max(...weights);
}

test("the trade sheet drops the margin under its dock whichever stylesheet loads last", () => {
  const own = marginWeight(css("./trade-sheet.module.css"), /> :last-child:has\(\[data-trade-dock\]\)/, /margin-block-end: 0;/);
  const shared = marginWeight(css("../../blast-ui/Sheet.module.css"), /\.hasDock > :last-child/);
  assert.ok(own > shared, `${own} must outweigh ${shared}`);
});
