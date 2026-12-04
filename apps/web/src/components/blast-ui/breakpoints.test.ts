import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The widths the app changes shape at, and the one spelling each boundary has.
 *
 * Home was drawn for four widths and had grown fourteen: 1200 and 1219 collapsed the same pill 19px
 * apart, 759.98 and 760 and 761 were three spellings of the same edge, and `min-width: 760px` sat on
 * top of `max-width: 760px`, so at exactly 760 a toast took both placements and the later one won.
 * None of that shows in a diff, and none of it shows at the widths anybody checks at; it shows as a
 * reflow a reader cannot explain, or as one pixel where the layout is neither.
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
  [1219, "the side column leaves, the third lane arrives, and the money pill shows the short amount"],
]);

/** Where one row, column or card runs out of room. Measured on the page, not chosen. */
const CONTENT: ReadonlyMap<number, string> = new Map([
  [360, "the narrowest phone: a rich row drops its separator, its vote button and its second figure"],
  [384, "a rich row drops HOT and the social count"],
  [400, "a rich row tightens its gaps and the tab strip gives up its margin"],
  [700, "the board's own preview rail; unreachable in the app, which reads the desk sheet from 761 up"],
  [860, "the dock's portfolio tiles, which stack rather than cut a figure"],
  [900, "the desktop row's positions cell"],
  [1180, "the card grid drops from six columns to four; P3.5 replaces it with `auto-fit`"],
]);

/** Home's own stylesheets: the shell, its toasts, the Home screens and the sheet ported from the boards. */
const HOME = [
  "blast-ui/AppShell.module.css",
  "blast-ui/Toasts.module.css",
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

/** Every width any `@media` in the app asks about, with the sheet that asks. */
function widths(): Width[] {
  const out: Width[] = [];
  for (const path of cssFiles(COMPONENTS)) {
    const sheet = relative(COMPONENTS, path);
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
    .filter((width) => HOME.some((home) => width.sheet === home || width.sheet.startsWith(home)))
    .filter((width) => !known(Number(width.px), width.kind));
  assert.deepEqual([...new Set(stray.map((width) => `${width.sheet}: ${width.kind}-width: ${width.px}px`))], [],
    `a width Home has no reason for yet. Give it one in SHAPE or CONTENT, or move it to the nearest:\n${
      [...SHAPE.keys()].join(", ")} (shape), ${[...CONTENT.keys()].join(", ")} (content)`);
});
