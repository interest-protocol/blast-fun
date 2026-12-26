import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";

import { HolderCount } from "./HolderCount.tsx";

/** The last value a sheet gives `property` for one selector, outside any query. */
function styled(sheet: string, selector: string, property: string): string | undefined {
  let last: string | undefined;
  postcss.parse(readFileSync(new URL(sheet, import.meta.url), "utf8")).walkRules((rule) => {
    if (rule.selector === selector && rule.parent?.type === "root") rule.walkDecls(property, ({ value }) => { last = value; });
  });
  return last;
}

const shrinks = (flex: string | undefined) => Number(flex?.split(" ")[1]);

/** On 2026-12-25 "+700 in 5m" left a 1,100 px window's Trending one cut letter of the ticker, and was cut itself at 800 px. */
test("in a narrow Trending row 'in 5m' leaves first and whole, then the change, and the ticker keeps its room", () => {
  const { document } = new JSDOM(renderToStaticMarkup(<HolderCount change={{ count: 700, expiresAtMs: Date.now() + 60_000 }} count={740} />)).window;
  const words = document.querySelector("[data-holder-change] > .words")!;
  assert.deepEqual([...words.children].map((part) => part.textContent), ["+700", " in 5m"], "each part wraps out of sight whole");

  const count = styled("./HolderCount.module.css", ".count", "flex");
  const ticker = styled("./desktop/DesktopTrending.module.css", ".withStats .identity", "flex");
  assert.ok(shrinks(count) >= 1000 * shrinks(ticker), `the change gives way long before the ticker: ${count} beside ${ticker}`);
  assert.equal(styled("./HolderCount.module.css", ".count", "min-inline-size"), "3rem", "the count itself stays");
});
