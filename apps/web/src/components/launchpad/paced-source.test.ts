import assert from "node:assert/strict";
import test from "node:test";

import type { MarketEventSource } from "./market-stream-hub.ts";
import { afterTold, atBatchEnd, pacedSource, tellLanded, type PaceClock } from "./paced-source.ts";

function stage() {
  let now = 0, visible = true;
  const watching = new Set<() => void>();
  let paint: (() => void)[] = [], painted: (() => void)[] = [];
  const timers = new Map<() => void, number>();
  const list = (at: () => (() => void)[]) => (run: () => void) => { at().push(run); return () => { at().splice(at().indexOf(run) >>> 0, 1); }; };
  const clock: PaceClock = {
    now: () => now, visible: () => visible,
    beforePaint: list(() => paint), afterPaint: list(() => painted),
    schedule: (run, ms) => { timers.set(run, now + ms); return () => timers.delete(run); },
    onVisibilityChange: (run) => { watching.add(run); return () => watching.delete(run); },
  };
  const on = new Map<string, (event: { data?: string }) => void>();
  const raw: MarketEventSource = { addEventListener: (type, run) => { on.set(type, run); }, close: () => {}, send: () => true };
  const source = pacedSource(raw, clock);
  return {
    source, watching,
    see: (shown: boolean) => { visible = shown; for (const run of watching) run(); },
    land: (type: string, data: string) => on.get(type)!({ data }),
    /** One frame: what waits for it, then the time the page took to draw it. */
    frame(took = 5) {
      const before = paint; paint = [];
      for (const run of before) run();
      now += took;
      const after = painted; painted = [];
      for (const run of after) run();
    },
    pass(ms: number) {
      now += ms;
      for (const [run, at] of [...timers]) if (at <= now) { timers.delete(run); run(); }
    },
  };
}

test("whatever lands before a paint is told in one batch, in order, with one end", () => {
  const { source, land, frame } = stage();
  const told: string[] = [];
  const end = () => told.push("end");
  for (const type of ["market", "stats"]) source.addEventListener(type, ({ data }) => { told.push(data!); assert.equal(atBatchEnd(end), true); });
  land("market", "1"); land("stats", "2"); land("market", "3");
  assert.deepEqual(told, []);
  frame();
  assert.deepEqual(told, ["1", "2", "3", "end"]);
  land("market", "4");
  frame();
  assert.deepEqual(told.slice(4), ["4", "end"], "a quick page is told every frame");
  assert.equal(atBatchEnd(end), false);
});

test("a page that needs long for an update gets twice that before the next, and misses nothing", () => {
  const { source, land, frame, pass } = stage();
  const told: string[] = [];
  source.addEventListener("market", ({ data }) => told.push(data!));
  land("market", "1");
  frame(217);
  land("market", "2"); land("market", "3");
  frame(); pass(300); frame();
  assert.deepEqual(told, ["1"]);
  pass(100); frame();
  assert.deepEqual(told, ["1", "2", "3"]);
  land("market", "4");
  frame(5_000);
  pass(400); pass(1_000);
  land("market", "5"); frame();
  assert.deepEqual(told, ["1", "2", "3", "4", "5"], "never more than a second");
});

test("a fence, a hidden page and an end do not wait, and come after what landed before them", () => {
  const { source, land, frame, see, watching } = stage();
  const told: string[] = [];
  for (const type of ["market", "status"]) source.addEventListener(type, ({ data }) => told.push(data!));
  land("market", "1"); land("status", "fence");
  assert.deepEqual(told, ["1", "fence"]);
  land("market", "2");
  see(false);
  assert.deepEqual(told, ["1", "fence", "2"], "what waited is told as the page is hidden");
  land("market", "3");
  assert.deepEqual(told, ["1", "fence", "2", "3"]);
  frame();
  source.close();
  land("market", "4");
  assert.equal(told.length, 4);
  assert.equal(watching.size, 0);
});

test("time in the background is no reason to rest", () => {
  const { source, land, frame, see, pass } = stage();
  const told: string[] = [];
  source.addEventListener("market", ({ data }) => told.push(data!));
  land("market", "1"); frame(400);
  see(false); pass(60_000); see(true);
  land("market", "2"); frame();
  assert.deepEqual(told, ["1", "2"]);
});

test("a deadline hears what has landed first, and a paint is timed from when the page was told", () => {
  const { source, land, frame } = stage();
  const told: string[] = [];
  source.addEventListener("market", ({ data }) => told.push(data!));
  land("market", "1"); frame(400);
  land("market", "2");
  afterTold(() => told.push("then"));
  assert.deepEqual(told, ["1"]);
  tellLanded();
  assert.deepEqual(told, ["1", "2", "then"]);
  source.close();
});

test("a listener that fails leaves the rest of the batch to the others", (t) => {
  const reported = t.mock.fn();
  const known = Object.getOwnPropertyDescriptor(globalThis, "reportError");
  Object.defineProperty(globalThis, "reportError", { value: reported, configurable: true });
  t.after(() => known ? Object.defineProperty(globalThis, "reportError", known) : Reflect.deleteProperty(globalThis, "reportError"));
  const { source, land, frame } = stage();
  const told: string[] = [];
  source.addEventListener("market", ({ data }) => { if (data === "1") throw new Error("bad"); told.push(data!); });
  land("market", "1"); land("market", "2");
  frame();
  assert.deepEqual(told, ["2"]);
  assert.equal(reported.mock.callCount(), 1);
});
