import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The widths the app changes shape at, and the one spelling each boundary has.
 *
 * A fractional edge between phone and desktop can leave a gap that is invisible on common
 * screen sizes. A width used as both a floor and a ceiling can make two rules apply at once.
 *
 * So a boundary is written one way — `max-width: N` below it, `min-width: N + 1` above — and a width
 * Home changes shape at is one of the few below, each with the reason it exists. A content floor (a
 * row that stops fitting, a column that has to go) is a separate list: it belongs to its own row, not
 * to the layout, and it is measured rather than chosen. Anything else is a width somebody reached for
 * because the layout broke there, which is the thing this test exists to make somebody say out loud.
 */

/** Where the chrome changes shape. Each is a `max-width`; its partner above is that plus one. */
const SHAPE: ReadonlyMap<number, string> = new Map([
  [760, "phone and desk: the Mobile board at and below, the Main board above"],
  [1219, "the wide Home layout gives way, and the dock includes the compact portfolio total"],
]);

/** Where one row, column or card runs out of room. Measured on the page, not chosen. */
const CONTENT: ReadonlyMap<number, string> = new Map([
  [359, "the bridge network picker drops from four columns to three below 360 px"],
  [360, "the narrowest phone: a rich row drops its separator, its vote button and its second figure"],
  [384, "a rich row drops HOT and the social count"],
  [400, "a rich row tightens its gaps and the tab strip gives up its margin"],
  [700, "the board's own preview rail; unreachable in the app, which reads the desk sheet from 761 up"],
  [860, "the dock's portfolio tiles, which stack rather than cut a figure"],
  [900, "the desktop row's positions cell"],
  [1000, "Home search has under 100px beside the personal filters, so search and view use icons"],
  [1099, "four columns or more: the layouts beside the view switch leave the tabs their least width"],
  [1279, "Home search gives up a little width so Add thesis fits beside the tabs on one row"],
]);

/** Home screens, Home blocks and their ported kit sheet. */
const HOME = [
  "blast-ui/kit/kit.css",
  "blast-ui/blocks/home/",
  "social/app-home/",
];

const COMPONENTS = fileURLToPath(new URL("../../components/", import.meta.url));

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

type Width = Readonly<{ sheet: string; kind: "min" | "max"; px: string }>;

/** Every width any Home `@media` asks about, with the sheet that asks. */
function widths(): Width[] {
  const out: Width[] = [];
  for (const path of cssFiles(COMPONENTS)) {
    const sheet = relative(COMPONENTS, path);
    if (!HOME.some((home) => sheet === home || sheet.startsWith(home))) continue;
    for (const query of readFileSync(path, "utf8").match(/@media[^{]*/g) ?? []) {
      for (const [, kind, px] of query.matchAll(/(min|max)-width: *([0-9.]+)px/g)) {
        out.push({ sheet, kind: kind as "min" | "max", px: px! });
      }
    }
  }
  return out;
}

test("a breakpoint is a whole number of pixels", () => {
  const fractional = widths().filter((width) => width.px.includes("."));
  assert.deepEqual(fractional.map((width) => `${width.sheet}: ${width.kind}-width: ${width.px}px`), [],
    "a fraction of a pixel is a third spelling of a boundary that already has two");
});

test("a boundary is written one way, so no width is both its own floor and its own ceiling", () => {
  const all = widths();
  const ceilings = new Set(all.filter((width) => width.kind === "max").map((width) => width.px));
  const both = all.filter((width) => width.kind === "min" && ceilings.has(width.px));
  assert.deepEqual([...new Set(both.map((width) => `${width.sheet}: min-width: ${width.px}px`))], [],
    "at exactly this width both sides apply and the later rule wins by accident: write the floor as that width plus one");
});

test("Home changes shape at the widths it says it does", () => {
  const known = (px: number, kind: "min" | "max") =>
    kind === "max" ? SHAPE.has(px) || CONTENT.has(px) : SHAPE.has(px - 1) || CONTENT.has(px - 1);
  const stray = widths()
    .filter((width) => !known(Number(width.px), width.kind));
  assert.deepEqual([...new Set(stray.map((width) => `${width.sheet}: ${width.kind}-width: ${width.px}px`))], [],
    `a width Home has no reason for yet. Give it one in SHAPE or CONTENT, or move it to the nearest:\n${
      [...SHAPE.keys()].join(", ")} (shape), ${[...CONTENT.keys()].join(", ")} (content)`);
});
