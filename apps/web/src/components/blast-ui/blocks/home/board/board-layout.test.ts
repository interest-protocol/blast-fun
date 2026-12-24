import assert from "node:assert/strict";
import test from "node:test";

import { boardPlaces, boardSeats, type BoardPlace, type BoardRoom } from "./board-layout.ts";

const ROOMS: readonly BoardRoom[] = [
  { w: 304, h: 396, phone: true }, { w: 374, h: 494, phone: true }, { w: 430, h: 700, phone: true },
  { w: 760, h: 640, phone: false }, { w: 1416, h: 588, phone: false }, { w: 1896, h: 860, phone: false },
];
const LEAST = { phone: 72, computer: 96 };
/** Sizes as a real board has them: one coin worth a lot more than the rest. */
const weights = (count: number) => Array.from({ length: count }, (_, at) => (2_000_000 / (at + 1) ** 3 + 60) ** .4);
const overlap = (a: BoardPlace, b: BoardPlace) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > .5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > .5;

test("every square can be hit and read: big enough, never long and thin, inside the board and on its own", () => {
  for (const room of ROOMS) {
    const least = room.phone ? LEAST.phone : LEAST.computer;
    for (let count = 1; count <= boardSeats(room); count++) {
      const places = boardPlaces(weights(count).map((weight) => ({ weight, was: null })), room);
      const say = `${count} coins on ${room.w}×${room.h}`;
      assert.equal(places.length, count, say);
      for (const [at, place] of places.entries()) {
        assert.ok(Math.min(place.w, place.h) >= least - .1, `${say}: ${place.w}×${place.h}`);
        assert.ok(Math.max(place.w / place.h, place.h / place.w) <= 2.56, `${say}: ${place.w}×${place.h}`);
        assert.ok(place.x >= -.1 && place.y >= -.1 && place.x + place.w <= room.w + .1 && place.y + place.h <= room.h + .1, say);
        assert.ok(!places.slice(at + 1).some((other) => overlap(place, other)), say);
      }
    }
  }
});

test("a phone shows 8 to 16 coins, a computer at most 36", () => {
  assert.deepEqual(ROOMS.map(boardSeats), [8, 12, 16, 17, 30, 36]);
  assert.equal(boardSeats({ w: 200, h: 90, phone: true }), 3, "never none");
});

test("the coin that is worth the most gets the biggest square, and one coin never fills the board", () => {
  const room = ROOMS[1]!;
  const areas = boardPlaces(weights(12).map((weight) => ({ weight, was: null })), room).map(({ w, h }) => w * h);
  assert.equal(Math.max(...areas), areas[0]);
  assert.ok(areas[0]! < room.w * room.h * .24);
});

test("a coin whose size barely changed stays where it was", () => {
  const room = ROOMS[4]!;
  const sizes = weights(20);
  const before = boardPlaces(sizes.map((weight) => ({ weight, was: null })), room);
  const after = boardPlaces(sizes.map((weight, at) => ({ weight: at === 7 ? weight * 1.04 : weight, was: before[at]! })), room);
  const moved = after.filter((place, at) => Math.hypot(place.x - before[at]!.x, place.y - before[at]!.y) > 40);
  assert.equal(moved.length, 0);
});

test("a board with no room for the smallest square still gives every coin one", () => {
  const places = boardPlaces(weights(3).map((weight) => ({ weight, was: null })), { w: 150, h: 100, phone: true });
  assert.equal(places.length, 3);
  assert.ok(places.every(({ w, h }) => w > 0 && h > 0));
});
