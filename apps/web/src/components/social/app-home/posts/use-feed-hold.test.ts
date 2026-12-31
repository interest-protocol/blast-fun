import assert from "node:assert/strict";
import test from "node:test";

import { whileTouched } from "#web/components/blast-ui/blocks/home/while-read.ts";

import { FREE, nextHold } from "./use-feed-hold.ts";

const after = (...changes: Parameters<typeof nextHold>[1][]) => changes.reduce(nextHold, FREE).reading;

test("a tap at the top holds a phone's feed until its reader has been down the page and back", () => {
  assert.equal(after({ finger: true }, { finger: false }), true);
  assert.equal(after({ finger: true }, { scrolled: true }, { finger: false }), true);
  assert.equal(after({ finger: true }, { scrolled: true }, { finger: false }, { scrolled: false }), false);
});

test("back at the top it stays held while the finger is down or the keyboard is inside, and then lets go", () => {
  const dragged = [{ finger: true }, { scrolled: true }, { scrolled: false }];
  assert.equal(after(...dragged), true);
  assert.equal(after(...dragged, { finger: false }), false);
  const tabbed = [{ focus: true }, { scrolled: true }, { finger: true }, { scrolled: false }, { finger: false }];
  assert.equal(after(...tabbed), true);
  assert.equal(after(...tabbed, { focus: false }), false);
});

test("a finger that stays down beside the feed holds nothing back, and one that stays on it does", () => {
  const [row, menu] = [{}, {}];
  const left = (...targets: object[]) => {
    const heard: unknown[] = [];
    const event = { currentTarget: { contains: (node: object) => node === row }, touches: targets.map((target) => ({ target })) };
    whileTouched((change) => heard.push(change)).onTouchEnd(event as never);
    return heard;
  };
  assert.deepEqual(left(menu), [{ finger: false }]);
  assert.deepEqual(left(menu, row), [{ finger: true }]);
  assert.deepEqual(left(), [{ finger: false }]);
});
