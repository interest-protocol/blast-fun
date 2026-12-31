import assert from "node:assert/strict";
import { test } from "node:test";
import { SemaphoreTimeoutError } from "@blast/server/lib/concurrency.ts";
import { createPictureLine } from "./share-image-line.ts";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A line drawing one picture at a time, whose eight places are all held until `free`. */
function fullLine(waitMs?: number) {
  const line = createPictureLine<string>(1, waitMs);
  const held = Promise.withResolvers<void>();
  const read: string[] = [];
  const ask = (key: string, signal?: AbortSignal) => line(key, async () => { read.push(key); await held.promise; return key; }, signal);
  const inWork = Array.from({ length: 8 }, (_, at) => ask(`held ${at}`));
  return { ask, read, free: async () => { held.resolve(); await Promise.all(inWork); } };
}

test("a picture that finds no place in three seconds is refused, and has read nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ask, read, free } = fullLine();
  const refused: Error[] = [];
  const late = ask("late").catch((error: Error) => { refused.push(error); });
  t.mock.timers.tick(2_900);
  await turn();
  assert.equal(refused.length, 0, "it still waits");
  t.mock.timers.tick(200);
  await late;
  assert.ok(refused[0] instanceof SemaphoreTimeoutError);
  assert.equal(read.includes("late"), false);
  await free();
  assert.equal(await ask("late"), "late", "the places are free again");
});

test("three seconds is also the longest wait to be drawn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const line = createPictureLine<void>(1);
  const drawn = Promise.withResolvers<void>();
  const first = line("first", async (slot) => { const release = await slot(); await drawn.promise; release(); });
  const second = line("second", async (slot) => { (await slot())(); });
  const refused = assert.rejects(second, SemaphoreTimeoutError);
  await turn();
  t.mock.timers.tick(3_000);
  await refused;
  drawn.resolve();
  await first;
});

test("only so many wait: the next picture is refused at once", async () => {
  const { ask, read, free } = fullLine();
  const waiting = Array.from({ length: 8 }, (_, at) => ask(`waiting ${at}`));
  await assert.rejects(ask("one too many"), SemaphoreTimeoutError);
  await free();
  await Promise.all(waiting);
  assert.equal(read.includes("one too many"), false);
});

test("a picture whose askers have all left leaves the line, and one still wanted stays", async () => {
  const { ask, read, free } = fullLine();
  const [one, two, other] = [new AbortController(), new AbortController(), new AbortController()];
  const wanted = ask("wanted", one.signal);
  const both = [ask("left", two.signal), ask("left", other.signal)].map((asked) => asked.catch((error: unknown) => error));
  const joined = ask("wanted");
  one.abort();
  two.abort();
  other.abort();
  await Promise.all(both);
  // Its place is free for others: seven more fit beside the one that is wanted.
  const more = Array.from({ length: 7 }, (_, at) => ask(`more ${at}`));
  const again = assert.rejects(ask("one too many"), SemaphoreTimeoutError);
  await free();
  await Promise.all([again, wanted, joined, ...more]);
  assert.equal(read.filter((key) => key === "wanted").length, 1, "one piece of work for both");
  assert.equal(read.includes("left"), false);
  assert.equal(await ask("left"), "left", "asked for later, it starts anew");
});

test("slow reads keep no other coin from being drawn, and only as many draw at once as there are slots", async () => {
  const line = createPictureLine<void>(1, 1_000);
  const held = Promise.withResolvers<void>();
  const slow = line("slow", () => held.promise);
  let drawing = 0;
  let most = 0;
  const draw = (key: string) => line(key, async (slot) => {
    const release = await slot();
    most = Math.max(most, ++drawing);
    await new Promise((resolve) => setTimeout(resolve, 2));
    drawing--;
    release();
  });
  await Promise.all([draw("a"), draw("b"), draw("c")]);
  assert.equal(most, 1);
  held.resolve();
  await slow;
});
