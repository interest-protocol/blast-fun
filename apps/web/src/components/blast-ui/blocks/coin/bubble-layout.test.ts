import assert from "node:assert/strict";
import test from "node:test";
import { frameOf, layoutBubbles, type BubbleInput, type BubbleLayout } from "./bubble-layout.ts";
import { SHAPES, shapeFor } from "./map-shape.ts";

/** Two hundred holders whose balances fall off as a real coin's do, with a few groups among them. */
const crowd = (count = 200): BubbleInput[] => Array.from({ length: count }, (_, i) => ({
  id: "w" + i, size: 1e9 / (i + 3) ** 1.4, group: i % 17 === 1 ? "g" + (i % 4) : undefined, tied: i % 17 === 1,
}));
const all = (layout: BubbleLayout) => [...layout.bubbles.values()];

/** How far the two bubbles that overlap most reach into each other. */
function overlap(layout: BubbleLayout) {
  const rows = all(layout);
  return Math.max(...rows.flatMap((a, i) => rows.slice(0, i).map(b => a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y))));
}

test("no bubble touches another or leans on the edge, in every shape and for few and many holders", () => {
  for (const shape of SHAPES) for (const count of [1, 5, 40, 200]) {
    const frame = frameOf(shape);
    const layout = layoutBubbles(crowd(count), frame);
    assert.equal(layout.bubbles.size, count);
    if (count > 1) assert.ok(overlap(layout) < .1, `${count} holders at ${shape} overlap by ${overlap(layout)}`);
    for (const { x, y, r } of all(layout)) assert.ok(x - r > 1.9 && y - r > 1.9 && x + r < frame.width - 1.9 && y + r < frame.height - 1.9);
  }
});

test("nothing settles under the zoom buttons", () => {
  const frame = frameOf(1.3);
  for (const { x, y, r } of all(layoutBubbles(crowd(), frame))) {
    for (const [right, foot] of [[5, 5], [14, 5]] as const) assert.ok(Math.hypot(x - (frame.width - right), y - (frame.height - foot)) > r + 4);
  }
});

test("a bubble's area is its balance", () => {
  const { bubbles } = layoutBubbles([{ id: "a", size: 400 }, { id: "b", size: 100 }, ...crowd(60).map(row => ({ ...row, size: 50 }))], frameOf(1));
  assert.ok(Math.abs(bubbles.get("a")!.r / bubbles.get("b")!.r - 2) < 1e-6);
});

test("the same answer draws the same map, and a refresh moves nobody", () => {
  const frame = frameOf(1.3);
  const first = layoutBubbles(crowd(), frame);
  assert.deepEqual(layoutBubbles(crowd(), frame), first);
  const next = layoutBubbles(crowd().map(row => ({ ...row, size: row.size * 1.01 })), frame, first);
  assert.equal(next.turn, first.turn);
  for (const [id, { x, y }] of next.bubbles) assert.deepEqual([x, y], [first.bubbles.get(id)!.x, first.bubbles.get(id)!.y]);
  assert.equal(layoutBubbles(crowd(190), frame, first).turn, first.turn + 1);
});

test("the wallets of a group stand together", () => {
  const { bubbles } = layoutBubbles([...crowd(60).map(row => ({ ...row, group: undefined })), { id: "a", size: 1e7, group: "g" }, { id: "b", size: 1e7, group: "g" }], frameOf(1.3));
  const [a, b] = [bubbles.get("a")!, bubbles.get("b")!];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r < 4.5);
});

test("empty balances still draw, and no holders draw nothing", () => {
  assert.ok(all(layoutBubbles([{ id: "a", size: 0 }, { id: "b", size: 0 }], frameOf(1))).every(({ x, y, r }) => Number.isFinite(x + y) && r > 0));
  assert.equal(layoutBubbles([], frameOf(1)).bubbles.size, 0);
});

test("the shape shows the whole map at once: tall on a phone, wide in a short window", () => {
  assert.equal(shapeFor(358, 844), .8);
  assert.ok(shapeFor(850, 700) > shapeFor(850, 1000));
});

test("a holder who joins on the spot where another stands gets one of its own", () => {
  const frame = frameOf(1);
  const alone = layoutBubbles([{ id: "a", size: 100 }], frame);
  const joined = layoutBubbles([{ id: "a", size: 100 }, { id: "b", size: 10 }], frame, alone);
  assert.ok(overlap(joined) < .1, `they overlap by ${overlap(joined)}`);
});
