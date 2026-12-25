import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { AllocationDonut, AllocationDot, type AllocationPortion } from "./AllocationDonut.tsx";

const WHOLE = 10_000;
const portions = (buyers: number, pool: number, team = 0, treasury = 0): readonly AllocationPortion[] => [
  { key: "buyers", name: "Buyers", label: "Presale buyers", tone: "public", bps: buyers },
  { key: "pool", name: "Pool", tone: "pool", bps: pool },
  { key: "team", name: "Team", tone: "other", bps: team },
  { key: "treasury", name: "Treasury", tone: "other", bps: treasury },
];
const draw = (parts: readonly AllocationPortion[]) => JSDOM.fragment(renderToStaticMarkup(<AllocationDonut label="Token split" portions={parts} />));
/** Every arc: where it starts on the ring as it is seen, from the top, and on the circle it is cut from. */
const arcs = (dom: DocumentFragment) => [...dom.querySelectorAll("circle[data-shade]")].map((arc) => {
  const cut = 0 - Number(arc.getAttribute("stroke-dashoffset"));
  const turn = Number(/^rotate\((\S+) 60 60\)$/.exec(arc.getAttribute("transform")!)![1]);
  return {
    shade: arc.getAttribute("data-shade"),
    cut,
    start: Math.round((cut + ((turn + 90) * WHOLE) / 360) * 1000) / 1000 + 0,
    length: Number(arc.getAttribute("stroke-dasharray")!.split(" ")[0]),
  };
});
const middle = (dom: DocumentFragment) => [...dom.querySelector("svg + span")!.children].map((part) => part.textContent);

test("the largest share is in the middle, with its name, and every part keeps its line", () => {
  const dom = draw(portions(4500, 3000, 2500));
  assert.deepEqual(middle(dom), ["45%", "Buyers"]);
  assert.deepEqual([...dom.querySelectorAll("dl > div")].map((row) => row.textContent), ["Presale buyers45%", "Pool30%", "Team25%", "Treasury0%"]);
  assert.deepEqual(arcs(dom).map(({ shade, start }) => [shade, start]), [["public", 0], ["pool", 4500], ["purple", 7500]]);
});

test("while it is typed the ring never runs past its circle, and a colour never changes hands", () => {
  assert.deepEqual(arcs(draw(portions(4500, 3000, 0, 2500))).map(({ shade }) => shade), ["public", "pool", "orange"], "Team at zero keeps violet for itself");
  for (const parts of [portions(9000, 6000, 3000), portions(10_000, 0), portions(1, 1), portions(Number.NaN, -200, 40)]) {
    const drawn = arcs(draw(parts));
    for (const { start, length } of drawn) assert.ok(start >= 0 && length > 0 && start + length <= WHOLE + 40, JSON.stringify(drawn));
  }
  assert.deepEqual(middle(draw(portions(0, 0))), ["0%"]);
});

test("a tiny share shows wherever it stands: no arc is painted over by the next", () => {
  for (const parts of [portions(6000, 10, 3990), portions(10, 9980, 10), portions(4990, 5000, 1, 9), portions(9000, 6000, 1, 2999)]) {
    const drawn = arcs(draw(parts));
    assert.equal(drawn.length, parts.filter(({ bps }) => bps > 0).length);
    drawn.forEach(({ start, length }, index) => {
      const next = drawn[index + 1]?.start ?? WHOLE + 0.001;
      assert.ok(length >= 40 && start + length <= next, JSON.stringify(drawn));
    });
  }
});

test("no arc starts or ends where two quarters of the circle meet, which leaves a notch", () => {
  const offQuarters = (place: number) => Math.abs(place - Math.round(place / 2500) * 2500);
  for (const parts of [portions(5000, 2500, 2500), portions(2580, 2420, 5000), portions(4500, 3000, 2500)]) {
    for (const { cut, length } of arcs(draw(parts))) assert.ok(offQuarters(cut) > 0.4 && offQuarters(cut + length) > 0.4, `${cut} to ${cut + length}`);
  }
});

test("a review has no line for a part at zero, and its colours are the form's", () => {
  const dom = JSDOM.fragment(renderToStaticMarkup(<AllocationDonut label="Token split" portions={portions(4500, 3000, 0, 2500)} settled />));
  assert.deepEqual([...dom.querySelectorAll("dl > div")].map((row) => [row.textContent, row.querySelector("[data-shade]")!.getAttribute("data-shade")]),
    [["Presale buyers45%", "public"], ["Pool30%", "pool"], ["Treasury25%", "orange"]]);
});

test("in a form the shares' own fields stand for the legend, each with its colour", () => {
  const dom = JSDOM.fragment(renderToStaticMarkup(
    <AllocationDonut label="Token split" note="90% of 100%" portions={portions(6000, 3000)}><AllocationDot other={1} tone="other" /><input aria-label="Presale buyers share" /></AllocationDonut>,
  ));
  assert.equal(dom.querySelector("dl"), null);
  assert.equal(dom.querySelector("input + dl, span[data-shade]")?.getAttribute("data-shade"), "orange");
  assert.match(dom.textContent ?? "", /60%Buyers90% of 100%/);
  assert.equal(dom.querySelectorAll("[style]").length, 0, "nothing the page's content policy would block");
});
