import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { LEDGER_CAP, SPACING_LEDGER, type LedgerEntry } from "./spacing-ledger.ts";
import { checkCss, type Violation } from "./spacing-scale.ts";

/**
 * Home V2 keeps to the 8-point scale (2026-12-09): every stylesheet the Home screens load,
 * the generated kit.css included, so the board is checked through its port. Catalog
 * example glue (`*.example.module.css`, `kit/example-rows.module.css`) matches the board's
 * sub-pixel lane offsets for the catalog's pixel comparisons and ships nowhere, so it is
 * left out.
 */
const WEB = new URL("../../../", import.meta.url);
const SCOPED_DIRS = ["src/components/blast-ui/", "src/components/social/app-home/"];
const EXAMPLE_GLUE = /(\.example\.module\.css|\/kit\/example-rows\.module\.css)$/;

function moduleSheets(dir: string): string[] {
  return readdirSync(new URL(dir, WEB), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) return moduleSheets(`${path}/`);
    return entry.name.endsWith(".module.css") && !EXAMPLE_GLUE.test(path) ? [path] : [];
  });
}

const FILES = [
  "src/components/blast-ui/kit/kit.css",
  "src/components/blast-ui/blast-ui.css",
  ...SCOPED_DIRS.flatMap(moduleSheets),
];

/** The phone width (max-width 760px), the other widths, or neither. */
function mediaOf(v: Violation): LedgerEntry["media"] {
  const media = v.media.replace(/\s+/g, "");
  if (media.includes("notalland(max-width:760px)")) return "desktop";
  if (media.includes("(max-width:760px)")) return "phone";
  return "";
}

function matches(entry: LedgerEntry, v: Violation): boolean {
  return entry.file === v.file && entry.media === mediaOf(v) && entry.selector === v.selector
    && entry.property === v.property && entry.value === v.value;
}

test("Home V2 stylesheets keep to the 8-point scale", () => {
  assert.ok(FILES.length > 100, `expected the Home V2 stylesheets, found ${FILES.length}`);
  const found = FILES.flatMap((file) => checkCss(readFileSync(new URL(file, WEB), "utf8"), file));
  const open = found.filter((v) => !SPACING_LEDGER.some((entry) => matches(entry, v)));
  assert.deepEqual(
    open.map((v) => `${v.file} ${mediaOf(v)} ${v.selector} { ${v.property}: ${v.value} } — ${v.reason}`),
    [],
  );
  const stale = SPACING_LEDGER.filter((entry) => !found.some((v) => matches(entry, v)));
  assert.deepEqual(stale.map((e) => `${e.file} ${e.selector} ${e.property}`), [], "ledger entries that match nothing");
  assert.ok(SPACING_LEDGER.length <= LEDGER_CAP, `the ledger holds ${SPACING_LEDGER.length} entries, over its cap of ${LEDGER_CAP}`);
});

// One planted case per door the checker has, each with the reason it must give, so a parser that
// silently matches nothing, or catches a case through the wrong door, cannot pass.
const PLANTED: ReadonlyArray<readonly [string, string, string]> = [
  ["plain px", ".a { gap: 13px; }", "spacing 13px"],
  ["rem", ".a { padding: 0.625rem; }", "spacing 10px"],
  ["one side of a shorthand", ".a { padding: 0 0 0 6px; }", "spacing 6px"],
  ["a negative inside calc()", ".a { margin: calc(-10px + 2px); }", "spacing 10px"],
  ["a logical property", ".a { padding-inline: 10px; }", "spacing 10px"],
  ["a spacing custom property", ".a { --pad: 3px; }", "spacing 3px"],
  ["a custom property with no kind", ".a { --mystery-gap: 8px; }", "has no kind"],
  ["the font shorthand", ".a { font: 13px/18px x; }", "line-height 18px"],
  ["a unitless ratio", ".a { line-height: 1.47; }", "unitless line-height"],
  ["a relative line-height", ".a { line-height: 1.25em; }", "relative line-height"],
  ["a percentage line-height", ".a { line-height: 120%; }", "relative line-height"],
  ["a retired token", ".a { padding: var(--s4); }", "retired token"],
  ["a retired token with a fallback", ".a { padding: var( --s4 , 1rem); }", "retired token"],
  ["spacing under 28px (the size exemption does not leak)", ".a { gap: 6px; }", "spacing 6px"],
  ["a control height", ".a { height: 34px; }", "size 34px"],
  ["a max size", ".a { max-height: 30px; }", "size 30px"],
  ["an offset", ".a { top: 10px; }", "offset 10px"],
  ["a corner", ".a { border-radius: 10px; }", "corner 10px"],
  ["the wrong toolbar radius", ".a { --rd-toolbar: .5rem; }", "--rd-toolbar must be 10px"],
  ["an off-grid launch height", ".a { --launch-height: 4.375rem; }", "size 70px"],
  ["a corner drawn by calc()", ".a { border-radius: calc(var(--rd-f) - 6px); }", "corner 10px"],
  ["a rule inside @media", "@media (max-width: 760px) { .a { margin-top: 5px; } }", "spacing 5px"],
  ["a declaration in an @media nested in its rule", ".a { color: red; @media (max-width: 760px) { gap: 13px; } }", "spacing 13px"],
  ["a rule nested after a declaration", ".a { color: red; .b { gap: 13px; } }", "spacing 13px"],
  ["a layout length", ".a { --aside: 301px; }", "layout length 301px"],
  ["a plain rule listed with a ::after", ".a, .b::after { margin: 5px; }", "spacing 5px"],
];

for (const [door, css, reason] of PLANTED) {
  test(`the spacing guard catches ${door}`, () => {
    const found = checkCss(css, "planted.css");
    assert.equal(found.length, 1, css);
    assert.ok(found[0]!.reason.includes(reason), `${css}: ${found[0]!.reason}`);
  });
}

test("the spacing guard passes a sheet on the scale", () => {
  const legal = `
    [data-blast-ui] [data-kit] { line-height: 1.47; }
    .a { padding: 4px 12px; margin: -16px 0 0; gap: 0.5rem; row-gap: 2px; border: 1px solid; }
    .a { height: 44px; min-height: max(44px, 2.75rem); width: 18px; flex-basis: 40px; }
    .a { line-height: 1.25rem; font: 600 0.875rem/1rem x; line-height: 1; }
    .a { border-radius: var(--rd-m); border-radius: 12px 12px 0 0; border-radius: 999px; }
    .a { top: 50%; left: 120px; --pad: 0.75rem; --rail: 4rem; --sh-pop: 0 0.125rem 0.375rem red; }
    .a::after { inset: -6px -4px; }
    button:where([data-kit], [data-kit] *).a::after { inset: -9px -4px; }
    .a { border-radius: calc(var(--rd-f) - 4px); bottom: calc(2.75rem + .75rem); }
    @media (max-width: 760px) { .a { padding: var(--blast-space-1) var(--blast-space-3); } }
    @keyframes k { from { margin-top: 3px; } }
  `;
  assert.deepEqual(checkCss(legal, "legal.css"), []);
});
