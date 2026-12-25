/**
 * Global stylesheets must not depend on the order Next emits CSS chunks in. That order follows the import graph, so an
 * unrelated import can flip it: #381 added a font import to the root layout, blast-ui.css moved ahead of globals.css,
 * and the base `button { min-height: 2.8rem }` beat the kit's equal-specificity reset, so every Home button grew to 45px.
 *
 * Three rules keep the cascade order-proof:
 * 1. globals.css, the base sheet, lives in one cascade layer, and no other sheet declares a layer. Every unlayered sheet
 *    then beats the base whatever the chunk order, and there is no layer order for chunk order to decide.
 * 2. The other global (non-module) sheets never size elements through an unscoped element selector: a `button` or `img`
 *    rule there reaches every page and fights the kit and the modules on specificity ties.
 * 3. Only shared-sheets.ts imports the global sheets, and every file directly in `app/` imports it first. Those files are
 *    part of every page, and Next links the not-found page's sheets even before the layout's. Next also packs sheets of
 *    different pages together, so one component's sheet ahead of the kit there pulls others with it: the kit's ring beat
 *    the Home row's own and ran into the coin's name.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../", import.meta.url));
const BASE = fileURLToPath(new URL("./globals.css", import.meta.url));
const BASE_LAYER = "mission-base";

const cssFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The top-level statements of a sheet: each block's prelude, or a bare statement ending in `;`. */
function topLevelPreludes(css: string): string[] {
  const preludes: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    if (char === "{") {
      if (depth === 0) preludes.push(css.slice(start, index).trim());
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) start = index + 1;
    } else if (char === ";" && depth === 0) {
      preludes.push(css.slice(start, index + 1).trim());
      start = index + 1;
    }
  }
  assert.equal(depth, 0, "unbalanced braces");
  const rest = css.slice(start).trim();
  if (rest) preludes.push(rest);
  return preludes;
}

/** Splits a selector list at its top-level commas, leaving those inside `:is()`, `:where()` and `:not()` alone. */
function selectorList(prelude: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < prelude.length; index += 1) {
    const char = prelude[index];
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === "," && depth === 0) {
      selectors.push(prelude.slice(start, index).trim());
      start = index + 1;
    }
  }
  selectors.push(prelude.slice(start).trim());
  return selectors;
}

const SIZE = /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|padding(?:-[a-z-]+)?|font(?:-size)?|line-height)$/;

/** Scoped means a class, id or attribute in the subject's own compound path, not only inside a `:not()` exclusion. */
const scoped = (selector: string) => /[.#]|\[(?!type\b)/.test(selector.replace(/:not\([^()]*\)/g, ""));
const KEYFRAME = /^(?:from|to|\d+(?:\.\d+)?%)$/;

/** Unscoped element-selector rules that set a size: `selector { property }` for every offender in the sheet. */
function unscopedSizeRules(css: string): string[] {
  const offenders: string[] = [];
  // Innermost blocks are style rules (no nesting in these sheets); at-rule preludes stop at the `{` before them.
  for (const [, prelude, body] of stripComments(css).matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) {
    const properties = body!
      .split(";")
      .map((declaration) => declaration.split(":")[0]!.trim().toLowerCase())
      .filter((property) => SIZE.test(property));
    if (properties.length === 0) continue;
    for (const selector of selectorList(prelude!.trim())) {
      if (KEYFRAME.test(selector) || scoped(selector)) continue;
      offenders.push(`${selector} { ${properties.join(", ")} }`);
    }
  }
  return offenders;
}

test("globals.css is one cascade layer, so unlayered sheets beat it whatever the chunk order", () => {
  assert.deepEqual(topLevelPreludes(stripComments(readFileSync(BASE, "utf8"))), [`@layer ${BASE_LAYER}`]);
});

test("no other stylesheet declares a cascade layer, so no layer order is left to chunk order", () => {
  const layered = cssFiles(SRC)
    .filter((file) => file !== BASE && /@layer\b/.test(stripComments(readFileSync(file, "utf8"))))
    .map((file) => relative(SRC, file));
  assert.deepEqual(layered, []);
});

test("global sheets outside the base layer never size elements through an unscoped element selector", () => {
  const offenders = cssFiles(SRC)
    .filter((file) => file !== BASE && !file.endsWith(".module.css"))
    .flatMap((file) => unscopedSizeRules(readFileSync(file, "utf8")).map((rule) => `${relative(SRC, file)}: ${rule}`));
  assert.deepEqual(offenders, []);
});

test("the global sheets come first on every page", () => {
  const importers = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
    .filter((file) => /^import "[^"]*(?<!\.module)\.css";/m.test(readFileSync(join(SRC, file), "utf8")));
  assert.deepEqual(importers, ["app/shared-sheets.ts"]);

  const app = join(SRC, "app");
  const late = readdirSync(app)
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .filter((file) => /^import .*/m.exec(readFileSync(join(app, file), "utf8"))?.[0] !== 'import "./shared-sheets.ts";');
  assert.deepEqual(late, []);
});

test("the size check catches the #381 shape and passes scoped and keyframe rules", () => {
  assert.deepEqual(unscopedSizeRules("button { min-width: 2.8rem; min-height: 2.8rem; padding: 0 }"), [
    "button { min-width, min-height, padding }",
  ]);
  assert.deepEqual(unscopedSizeRules("@media (pointer: coarse) { img, :where(button) { height: 4px } }"), [
    "img { height }",
    ":where(button) { height }",
  ]);
  assert.deepEqual(unscopedSizeRules("button:not(.x) { min-height: 1px } button[type] { font: 400 20px/1 x }"), [
    "button:not(.x) { min-height }",
    "button[type] { font }",
  ]);
  assert.deepEqual(
    unscopedSizeRules(
      ":where([data-blast-ui]) button { min-height: 0 } .k-btn { height: 32px } @keyframes grow { from { width: 0 } to { width: 10px } }",
    ),
    [],
  );
  assert.deepEqual(topLevelPreludes(stripComments("@layer a { button { color: red } } button { min-height: 1px }")), [
    "@layer a",
    "button",
  ]);
});
