/**
 * No rule asks `:has()` about the page's outer parts to style something inside them (`.shell:has(…) .rail`). After one
 * such rule has matched, Chrome restyles every part named in any `:has()` rule of the site each time anything is added
 * to the page or taken away: about 200 ms for one digit on Home, against 2 ms without them. The outer part can set a custom
 * property on itself, or the inner part can ask about itself (`.rail:has(~ .main …)`).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const SRC = new URL("../", import.meta.url);
const OUTER = /^(html|:root|body|#main|\.(shell|page|layout|market)|\[data-(blast-ui|app-shell|coin-page|sale-page|desktop-home|phone-home)[^\]]*\])(?![\w-])/;

/** The shell's own names for the page's column; elsewhere a card may use them. */
const SHELL_COLUMN = /^\.(main|view)(?![\w-])/;

/** `a:has(b c) > d` → ["a:has(b c)", "d"]: the parts between the selector's own combinators, without `:global()`. */
function parts(selector: string): string[] {
  const found = [""];
  const open: string[] = [];
  for (const token of selector.trim().match(/:global\(|[([\])]|[^([\])]/g) ?? []) {
    const closes = token === ")" || token === "]" ? open.pop() : undefined;
    if (token.endsWith("(") || token === "[") open.push(token);
    if (token === ":global(" || closes === ":global(") continue;
    if (/[\s>+~]/.test(token) && open.every((bracket) => bracket === ":global(")) found.push("");
    else found[found.length - 1] += token;
  }
  return found.filter(Boolean);
}

const marksOuterPart = (selector: string, outer = OUTER): boolean =>
  parts(selector).slice(0, -1).some((part) => part.includes(":has(") && outer.test(part));

test("a :has() rule never styles what is inside the page's outer parts", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
  const found: string[] = [];
  for (const file of files) {
    postcss.parse(readFileSync(new URL(file, SRC), "utf8")).walkRules((rule) => {
      const inShell = file.endsWith("AppShell.module.css");
      for (const selector of rule.selectors) if (marksOuterPart(selector) || (inShell && marksOuterPart(selector, SHELL_COLUMN))) found.push(`${file}:${rule.source?.start?.line} ${selector}`);
    });
  }
  assert.deepEqual(found, []);
});

test("the check tells an outer part's own style from the style of something inside it", () => {
  assert.equal(marksOuterPart(".shell:has(:global([data-sale-page])) .rail"), true);
  assert.equal(marksOuterPart(":global(html):has([data-shell-dock]) ol.toasts"), true);
  assert.equal(marksOuterPart(":global(html[data-tabbar]:not(:has(:focus-visible))) .shell"), true);
  assert.equal(marksOuterPart(":global([data-coin-page]:not([data-sale-page]):has(#coin-trade)) .chart"), true);
  assert.equal(marksOuterPart(".shell:has(.asideCards > *)::after"), false);
  assert.equal(marksOuterPart(":global([data-blast-ui] .k-amt-sub):has(> .open) > :first-child"), false);
  assert.equal(marksOuterPart(".rail:has(~ .main [data-sale-page]) .navItem"), false);
});
