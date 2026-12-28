import assert from "node:assert/strict";
import test from "node:test";
import { readPlaces } from "./read-places.ts";

test("few reads run at a time, some wait for their turn, and the others are refused at once", async () => {
  const places = readPlaces({ most: 1, waiting: 2, waitMs: 40 });
  const first = Promise.withResolvers<string>();
  const slow = places(() => first.promise);
  const next = places(async () => "next");
  const later = places(() => new Promise<string>(() => undefined));
  assert.equal(await places(async () => "refused"), null);
  first.resolve("first");
  assert.deepEqual([await slow, await next], ["first", "next"]);
  assert.equal(await places(async () => "too long"), null, "it waited its time");
  void later;
});

test("a read that fails gives its place back", async () => {
  const places = readPlaces({ most: 1, waiting: 0, waitMs: 10 });
  await assert.rejects(places(() => Promise.reject(new Error("down"))), /down/);
  assert.equal(await places(async () => "read"), "read");
});
