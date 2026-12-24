import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Resvg } from "@resvg/resvg-js";

import * as Icons from "./Icons.tsx";

/** How far, in 24ths of the box, the middle of a drawing may sit from the middle of its box: under half a pixel at 20 px. */
const MAX_OFF = 0.55;

/** Moved on purpose. Play: a triangle carries its weight on the left, so it sits to the right to look centred. */
const PLACED_BY_EYE = new Set(["PlayIcon"]);

/** A second name for one picture, on purpose: the lint tells a disclosure's chevron from "next" and from a coin button's caret. */
const ALIASES = new Set(["NextIcon", "CoinCaretIcon"]);

const drawn = [
  ...Object.entries(Icons)
    .filter(([name]) => /(Icon|Logo|Mark|Badge)$/.test(name) && !["ExpandIcon", "ScheduleIcon"].includes(name) && !ALIASES.has(name))
    .map(([name, Icon]) => ({ name, svg: renderToStaticMarkup(createElement(Icon as ComponentType)) }))
    .filter(({ svg }) => svg.startsWith("<svg")),
  ...[false, true].map((expanded) => ({ name: `ExpandIcon ${expanded}`, svg: renderToStaticMarkup(<Icons.ExpandIcon expanded={expanded} />) })),
  // The schedule's own drawings; its other names are icons of the set.
  ...(["risk", "canceled", "paid", "send", "total"] as const).map((name) => ({ name: `ScheduleIcon ${name}`, svg: renderToStaticMarkup(<Icons.ScheduleIcon name={name} />) })),
];

/** One icon as a picture 48 px wide, so nothing about how its markup is written matters. */
const draw = (svg: string) =>
  new Resvg(svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'), { fitTo: { mode: "width", value: 48 }, font: { loadSystemFonts: false } });

/** The middle of what is drawn, measured from the middle of the box, in 24ths of it. */
function offCentre(svg: string) {
  const [x, y, width, height] = svg.match(/viewBox="([^"]+)"/)![1]!.split(" ").map(Number) as [number, number, number, number];
  const ink = draw(svg).getBBox();
  assert.ok(ink, "the icon draws something");
  return { x: (ink.x + ink.width / 2 - x - width / 2) * (24 / width), y: (ink.y + ink.height / 2 - y - height / 2) * (24 / height) };
}

test("every icon sits in the middle of its own box", () => {
  assert.ok(drawn.length > 60, `the set was read (${drawn.length})`);
  const off = drawn.flatMap(({ name, svg }) => {
    if (PLACED_BY_EYE.has(name)) return [];
    const { x, y } = offCentre(svg);
    return Math.abs(x) > MAX_OFF || Math.abs(y) > MAX_OFF ? [`${name}: ${x.toFixed(2)} across, ${y.toFixed(2)} down`] : [];
  });
  assert.deepEqual(off, []);
});

test("no two icons are the same picture", () => {
  const seen = new Map<string, string>();
  const twice = drawn.flatMap(({ name, svg }) => {
    const picture = draw(svg.replace(/ stroke-width="[^"]*"/, ' stroke-width="1.8"')).render().pixels.toString("base64");
    const first = seen.get(picture);
    seen.set(picture, first ?? name);
    return first ? [`${name} is ${first}`] : [];
  });
  assert.deepEqual(twice, []);
});
