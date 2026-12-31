import assert from "node:assert/strict";
import { test } from "node:test";
import { SemaphoreTimeoutError } from "@blast/server/lib/concurrency.ts";
import { createPictureLine } from "./share-image-cache.ts";

test("a picture is let in before it reads, and one that finds no place reads nothing", async () => {
  const line = createPictureLine(1, 20);
  const held = Promise.withResolvers<void>();
  let reads = 0;
  const slow = () => line(async () => { reads++; await held.promise; });
  const inWork = Array.from({ length: 8 }, slow);
  await assert.rejects(slow(), SemaphoreTimeoutError);
  assert.equal(reads, 8);
  held.resolve();
  await Promise.all(inWork);
  await slow();
  assert.equal(reads, 9, "their places are free again");
});

test("slow reads keep no other coin from being drawn, and only as many draw at once as there are slots", async () => {
  const line = createPictureLine(1, 1_000);
  const held = Promise.withResolvers<void>();
  const slow = line(() => held.promise);
  let drawing = 0;
  let most = 0;
  const draw = () => line(async (slot) => {
    const release = await slot();
    most = Math.max(most, ++drawing);
    await new Promise((resolve) => setTimeout(resolve, 2));
    drawing--;
    release();
  });
  await Promise.all([draw(), draw(), draw()]);
  assert.equal(most, 1);
  held.resolve();
  await slow;
});
