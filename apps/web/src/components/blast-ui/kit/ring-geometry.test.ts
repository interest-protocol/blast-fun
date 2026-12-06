import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ringPath } from "./ring-geometry.ts";

/**
 * The ring is drawn in `Tile.tsx` but sized in `kit.css`, and `kit.css` is generated from the
 * board, so the two can drift apart with nothing to catch it. Before 2026-12-04 they had: the
 * desktop ring carried a 15 px corner around an 8 px tile, which opened a 4 px dark band
 * between the artwork and the ring. These tests read the sizes back out of the stylesheet.
 */
const css = readFileSync(new URL("./kit.css", import.meta.url), "utf8");

/** The last value a declaration takes in the sheet, so the desktop block wins over the phone one. */
function decl(selector: string, prop: string): string {
  const rules = [...css.matchAll(new RegExp(`\\[data-blast-ui\\] ${selector}\\{([^}]*)\\}`, "g"))];
  assert.ok(rules.length > 0, `no rule for ${selector}`);
  const values = rules.flatMap((rule) => [...rule[1]!.matchAll(new RegExp(`(?:^|;)${prop}:([^;]+)`, "g"))].map((m) => m[1]!));
  assert.ok(values.length > 0, `${selector} sets no ${prop}`);
  return values[values.length - 1]!.trim();
}

const RADIUS: Readonly<Record<string, number>> = { "--rd-xs": 4, "--rd-s": 6, "--rd-m": 8, "--rd-l": 12 };

function tileRadius(selector: string): number {
  const token = decl(selector, "--k-r").replace(/var\(|\)/g, "");
  const px = RADIUS[token];
  assert.ok(px !== undefined, `unknown radius token ${token}`);
  return px;
}

/** The corner radius and the inset of a rounded-square path that starts at its top edge's midpoint. */
function shapeOf(d: string) {
  const m = /^M([\d.]+) ([\d.]+)H[\d.]+A([\d.]+) /.exec(d);
  assert.ok(m, `path is not a rounded square: ${d}`);
  return { startX: Number(m[1]), inset: Number(m[2]), radius: Number(m[3]) };
}

/**
 * Each form as kit.css draws it, by the selectors that size it: the tile it wraps, the SVG's
 * box, and the stroke's width. `Tile.tsx`'s `RING` table must agree with these.
 */
const FORMS = [
  { name: "line", tile: "\\.k-tile\\.sm", svg: "\\.lr-rsvg", stroke: "\\.lr-rsvg path" },
  { name: "rich", tile: "\\.k-tile", svg: "\\.lr-r40>\\.lr-rsvg", stroke: "\\.lr-r40>\\.lr-rsvg path" },
  { name: "desktop", tile: "\\.lr2-ic>\\.k-tile", svg: "\\.lr2-ic \\.lr-rsvg", stroke: "\\.lr2-ic \\.lr-rsvg path" },
] as const;

/** Reads a form's three numbers straight out of the stylesheet. */
function sizesOf(form: (typeof FORMS)[number]) {
  return {
    tile: Number.parseFloat(decl(form.tile, "--k-s")),
    corner: tileRadius(form.tile),
    box: Number.parseFloat(decl(form.svg, "width")),
    stroke: Number.parseFloat(decl(form.stroke, "stroke-width")),
  };
}

test("the ring corner is the tile's corner plus the same offset on every side", () => {
  for (const form of FORMS) {
    const { tile, corner, box, stroke } = sizesOf(form);
    const { inset, radius } = shapeOf(ringPath(box, tile, corner, stroke));
    const offset = (box - inset * 2 - tile) / 2;
    assert.ok(offset > 0, `${form.name}: the ring should sit outside the tile`);
    assert.equal(radius, corner + offset, `${form.name}: a concentric corner is ${corner} + ${offset}`);
  }
});

test("only a hairline of background shows between the tile and the ring", () => {
  for (const form of FORMS) {
    const { tile, corner, box, stroke } = sizesOf(form);
    const { inset } = shapeOf(ringPath(box, tile, corner, stroke));
    const gap = (box - inset * 2 - tile) / 2 - stroke / 2;
    assert.ok(gap > 0 && gap <= 1, `${form.name}: gap of ${gap}px should be over 0 and at most 1`);
  }
});

test("the ring fits inside its box, so no corner is clipped", () => {
  for (const form of FORMS) {
    const { tile, corner, box, stroke } = sizesOf(form);
    const { inset } = shapeOf(ringPath(box, tile, corner, stroke));
    assert.ok(inset - stroke / 2 >= 0, `${form.name}: the stroke's outer edge falls outside the ${box}px box`);
  }
});

test("the ring starts at top centre, so the fill runs from 12 o'clock", () => {
  const { startX, inset } = shapeOf(ringPath(48, 40, 8, 1.5));
  assert.equal(startX, inset + (48 - inset * 2) / 2, "the path should start at the top edge's midpoint");
});
