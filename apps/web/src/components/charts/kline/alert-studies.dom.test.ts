import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import type { AlertLine } from "./alert-studies.ts";

// The chart library reads the window as it loads.
installTestDom();
const { ALERT_REMOVE, alertFigures, beyondText } = await import("./alert-studies.ts");

const line = (over: Partial<AlertLine> = {}): AlertLine => ({ line: "orange", chip: "brown", text: "black", card: "black", family: "sans", level: "$4.8M", draft: false, touch: false, ...over });
const reach = (figures: ReturnType<typeof alertFigures>) => {
  const held = figures.find(({ type }) => type === "polygon")?.attrs as { coordinates: { y: number }[] } | undefined;
  return held ? held.coordinates.at(-1)!.y - held.coordinates[0]!.y : 0;
};

test("the line being set has room for a fingertip, a set one is only looked at on a phone", () => {
  assert.equal(reach(alertFigures({ x: 0, y: 100 }, line({ draft: true, touch: true }), 300)), 44);
  assert.equal(reach(alertFigures({ x: 0, y: 100 }, line({ touch: true }), 300)), 0);
  assert.ok(alertFigures({ x: 0, y: 100 }, line({ touch: true }), 300).every(({ ignoreEvent }) => ignoreEvent));
  assert.ok(alertFigures({ x: 0, y: 100 }, line(), 300).some(({ key, ignoreEvent }) => key === ALERT_REMOVE && !ignoreEvent));
  assert.deepEqual(alertFigures(undefined, line(), 300), []);
});

test("alerts past the edge are one chip: the nearest one's amount and how many more", () => {
  assert.equal(beyondText(line(), 5, true, []), "Alert at $4.8M ↑");
  assert.equal(beyondText(line(), 5, true, [6, 9]), "Alert at $4.8M and 2 more ↑");
  assert.equal(beyondText(line(), 9, true, [5]), null, "a nearer one says it");
  assert.equal(beyondText(line(), 2, false, [1]), "Alert at $4.8M and 1 more ↓");
  assert.equal(beyondText(line(), 1, false, [2]), null);
});
