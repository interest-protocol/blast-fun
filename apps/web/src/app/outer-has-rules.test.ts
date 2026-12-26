/**
 * No rule asks `:has()` about the page's outer parts to style something inside them (`.shell:has(…) .rail`). After one
 * such rule has matched, Chrome restyles every part named in any `:has()` rule of the site each time anything is added
 * to the page or taken away: about 200 ms for one digit on Home, against 2 ms without them. The outer part can set a custom
 * property on itself, or the inner part can ask about itself (`.rail:has(~ .main …)`).
 *
 * The parts named to the right of a `:has()` are one list for the whole site. A bare tag there (`.menu:has(…) > svg`)
 * puts every icon on it, and a part with no name at all (`> :first-child`, `:where(:hover)`) puts everything on it: each
 * row of Home that holds a `:has()` of its own was then restyled whole at every trade. Name the part by its class or
 * attribute, or let it ask about itself (`> :first-child:has(~ .open)`).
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

/** `:is(.a, b > .c)` → its pseudo-class, what is in the brackets, and what is left of the part without them. */
function brackets(part: string): { rest: string; groups: { name: string; inner: string }[] } {
  const groups: { name: string; inner: string }[] = [];
  let rest = "";
  let depth = 0;
  for (const piece of part.match(/:[\w-]+\(|[()]|[^()]/g) ?? []) {
    if (piece.endsWith("(") && depth === 0) groups.push({ name: piece.slice(1, -1), inner: "" });
    else if (piece === ")" && depth === 1) { depth = 0; continue; }
    else if (depth > 0) groups.at(-1)!.inner += piece;
    else rest += piece;
    if (piece.endsWith("(")) depth += 1;
    if (piece === ")") depth -= 1;
  }
  return { rest, groups };
}

/** A class, id or attribute says which part it is; `:is()` and `:where()` do when each choice in them does. */
function isNamed(part: string): boolean {
  const { rest, groups } = brackets(part);
  return /[.#[]/.test(rest) || groups.some(({ name, inner }) =>
    (name === "is" || name === "where") && postcss.list.comma(inner).every((choice) => isNamed(parts(choice).at(-1) ?? "")));
}

const stylesUnnamedPart = (selector: string): boolean => {
  const all = parts(selector);
  return all.slice(0, -1).some((part) => part.includes(":has(")) && !isNamed(all.at(-1)!);
};

function rulesWhere(breaks: (selector: string, file: string) => boolean): string[] {
  const found: string[] = [];
  for (const file of readdirSync(SRC, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".css")) continue;
    postcss.parse(readFileSync(new URL(file, SRC), "utf8")).walkRules((rule) => {
      for (const selector of rule.selectors) if (breaks(selector, file)) found.push(`${file}:${rule.source?.start?.line} ${selector}`);
    });
  }
  return found;
}

test("a :has() rule never styles what is inside the page's outer parts", () => {
  assert.deepEqual(rulesWhere((selector, file) =>
    marksOuterPart(selector) || (file.endsWith("AppShell.module.css") && marksOuterPart(selector, SHELL_COLUMN))), []);
});

test("a :has() rule names the part it styles inside", () => {
  assert.deepEqual(rulesWhere(stylesUnnamedPart), []);
});

test("the check tells a named part from a bare tag and from no name at all", () => {
  for (const unnamed of [
    ".item:has([data-pending]) > svg", ".setting:has(> .two) > :first-child", ".row:has(.x) > div:last-child:not([data-check])",
    '[data-blast-ui] :where(button, label:has([type="checkbox"])) :where(:hover)', ".wrap:has(.menu) :is(.link, button)",
  ]) assert.equal(stylesUnnamedPart(unnamed), true, unnamed);
  for (const named of [
    ".cell:has([data-change]) > .label", ".wrap:has(.menu) :is(.link, button[type])", ".amount > :first-child:has(~ .open)",
    ".row:has(.x) > [data-check]:last-child", ".row:has(.cue)::after", ':global(.k-seg):has(> button:active) > :global(.k-thumb)',
  ]) assert.equal(stylesUnnamedPart(named), false, named);
});

test("the check tells an outer part's own style from the style of something inside it", () => {
  assert.equal(marksOuterPart(".shell:has(:global([data-sale-page])) .rail"), true);
  assert.equal(marksOuterPart(":global(html):has([data-shell-dock]) ol.toasts"), true);
  assert.equal(marksOuterPart(":global(html[data-tabbar]:not(:has(:focus-visible))) .shell"), true);
  assert.equal(marksOuterPart(":global([data-coin-page]:not([data-sale-page]):has(#coin-trade)) .chart"), true);
  assert.equal(marksOuterPart(".shell:has(.asideCards > *)::after"), false);
  assert.equal(marksOuterPart(":global([data-blast-ui] .k-amt-sub):has(> .open) > .dollars"), false);
  assert.equal(marksOuterPart(".rail:has(~ .main [data-sale-page]) .navItem"), false);
});
