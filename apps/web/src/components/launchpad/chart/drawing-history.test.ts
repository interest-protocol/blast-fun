import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChartDrawing } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import { applyStep, NO_HISTORY, stepBetween, stillOurs, withStep } from "./drawing-history.ts";

const line = (id: string, price = 1): ChartDrawing => ({ id, tool: "line", points: [{ at: 1, price, unit: "usd", quote: "SUI" }] });

test("each change can be taken back and made again, and leaves what another tab drew", () => {
  const [a, b, moved, theirs] = [line("a"), line("b"), line("a", 2), line("theirs")];
  const cases: readonly (readonly [string, readonly ChartDrawing[], readonly ChartDrawing[]])[] = [["one drawn", [a], [a, b]], ["one moved", [a, b], [moved, b]], ["one removed", [a, b], [b]], ["all removed", [a, b], []]];
  for (const [name, before, after] of cases) {
    const step = stepBetween(before, after);
    const ids = (drawings: readonly ChartDrawing[]) => [...drawings].sort((x, y) => x.id.localeCompare(y.id));
    assert.deepEqual(ids(applyStep([...after, theirs], step, true)), ids([...before, theirs]), name + ", back");
    assert.deepEqual(ids(applyStep([...before, theirs], step, false)), ids([...after, theirs]), name + ", again");
  }
  assert.deepEqual(stepBetween([a], [a]), []);
});

test("a new change ends what could be made again, and only the last fifty are kept", () => {
  const step = stepBetween([], [line("a")]);
  let history = withStep({ ...NO_HISTORY, future: [step] }, "coin", step);
  assert.deepEqual([history.past.length, history.future.length, history.coin], [1, 0, "coin"]);
  for (let index = 0; index < 60; index++) history = withStep(history, "coin", step);
  assert.equal(history.past.length, 50);
});

test("a drawing another tab moved or removed since is not taken back, nor made again", () => {
  const [a, b] = [line("a"), line("b")];
  const step = stepBetween([a, b], [line("a", 2), line("b", 2)]);
  const mine = (drawings: readonly ChartDrawing[], back: boolean) => stillOurs(drawings, step, back).map(({ id }) => id);
  assert.deepEqual(mine([line("a", 2), line("b", 2)], true), ["a", "b"], "read again from storage it is the same");
  assert.deepEqual(mine([line("a", 3), line("b", 2)], true), ["b"], "moved there");
  assert.deepEqual(mine([line("b", 2)], true), ["b"], "removed there");
  assert.deepEqual(mine([a, line("b", 9)], false), ["a"]);
  assert.deepEqual(stillOurs([a], stepBetween([a], []), true), [], "one removed here and drawn again there");
});
