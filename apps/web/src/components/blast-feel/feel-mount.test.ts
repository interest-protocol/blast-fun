import assert from "node:assert/strict";
import test from "node:test";

import { mountPresses } from "./feel-mount.ts";
import { feelActive, FeelScope, type FeelEventTarget, type FeelScopeHost } from "./feel-scope.ts";

/**
 * OA-23 / FEEL-LAYER.md §5: the leak check.
 *
 * The gate's base build keeps every timer in `BX.timers`, every frame in
 * `BX.rafs` and every listener on one `AbortController`, clears them in one
 * `bxStop()`, and reports `window.bxActive()`. Its own leak check is "20 enters
 * and exits leave 0 timers, 0 frames and the same listener count".
 *
 * The Feel lab is the one part of the gate outside that discipline: bare
 * `setTimeout`, nine permanent capture listeners, a coin appended to
 * `document.body`, nothing registered anywhere. This is that discipline put
 * back, and this file is the gate's own leak check run against it — the same 20
 * cycles, over the real mount path, with a pending timer, a pending frame, a
 * live listener and a coin still on the page in every one of them.
 */

type Harness = Readonly<{
  host: FeelScopeHost;
  pending: () => Readonly<{ timeouts: number; intervals: number; frames: number }>;
  fire: (id: number) => void;
}>;

function fakeHost(): Harness {
  let next = 1;
  const timeouts = new Map<number, () => void>();
  const intervals = new Map<number, () => void>();
  const frames = new Map<number, (time: number) => void>();
  return {
    host: {
      setTimeout(handler) {
        const id = next++;
        timeouts.set(id, handler);
        return id;
      },
      clearTimeout(id) {
        timeouts.delete(id);
      },
      setInterval(handler) {
        const id = next++;
        intervals.set(id, handler);
        return id;
      },
      clearInterval(id) {
        intervals.delete(id);
      },
      requestAnimationFrame(callback) {
        const id = next++;
        frames.set(id, callback);
        return id;
      },
      cancelAnimationFrame(id) {
        frames.delete(id);
      },
    },
    pending: () => ({ timeouts: timeouts.size, intervals: intervals.size, frames: frames.size }),
    fire(id) {
      const handler = timeouts.get(id);
      timeouts.delete(id);
      handler?.();
    },
  };
}

type Listening = Readonly<{
  target: FeelEventTarget;
  count: () => number;
  captureOnly: () => boolean;
  emit: (type: string, event: unknown) => void;
}>;

function fakeTarget(): Listening {
  type Entry = { type: string; callback: EventListenerOrEventListenerObject | null; options?: AddEventListenerOptions | boolean };
  const listeners: Entry[] = [];
  const target: FeelEventTarget = {
    addEventListener(type, callback, options) {
      listeners.push({ type, callback, options: options as AddEventListenerOptions | boolean | undefined });
    },
    removeEventListener(type, callback) {
      const at = listeners.findIndex((entry) => entry.type === type && entry.callback === callback);
      if (at >= 0) listeners.splice(at, 1);
    },
  };
  return {
    target,
    count: () => listeners.length,
    captureOnly: () => listeners.every((entry) => typeof entry.options === "object" && entry.options?.capture === true),
    emit(type, event) {
      for (const entry of [...listeners]) {
        if (entry.type !== type) continue;
        const callback = entry.callback;
        if (typeof callback === "function") (callback as unknown as (value: unknown) => void)(event);
        else callback?.handleEvent(event as Event);
      }
    },
  };
}

test("every press and key on the page is reported once: a mouse as it goes down, a finger as it lifts", () => {
  const listening = fakeTarget();
  const scope = new FeelScope(fakeHost().host);
  let presses = 0;
  mountPresses(listening.target, scope, () => { presses += 1; });
  assert.equal(listening.captureOnly(), true, "heard before the page's own handler");
  const reported = (type: string, event: unknown) => {
    const before = presses;
    listening.emit(type, event);
    return presses - before;
  };
  assert.deepEqual(
    [
      reported("pointerdown", { button: 0, pointerType: "mouse" }), reported("pointerup", { button: 0, pointerType: "mouse" }),
      reported("pointerdown", { button: 0, pointerType: "touch" }), reported("pointerup", { button: 0, pointerType: "touch" }),
      reported("pointerdown", { button: 2, pointerType: "mouse" }), reported("keydown", { key: "a" }),
    ],
    [1, 0, 0, 1, 0, 1],
  );
  scope.stop();
  assert.equal(listening.count(), 0);
});

test("a one-shot timer and a frame deregister themselves when they run", () => {
  const harness = fakeHost();
  const scope = new FeelScope(harness.host);
  let ran = 0;
  const id = scope.after(() => {
    ran += 1;
  }, 220);
  assert.equal(scope.active().timers, 1);
  harness.fire(id);
  assert.equal(ran, 1);
  assert.equal(scope.active().timers, 0, "the timer is gone before the handler runs, as bxAfter does");
  scope.stop();
});

test("a stopped scope takes everything with it and refuses new work", () => {
  const harness = fakeHost();
  const listening = fakeTarget();
  const scope = new FeelScope(harness.host);
  scope.after(() => undefined, 220);
  scope.every(() => undefined, 650);
  scope.raf(() => undefined);
  scope.on(listening.target, "pointerup", () => undefined);
  let removed = 0;
  scope.own({
    remove() {
      removed += 1;
    },
  });
  assert.deepEqual(scope.active(), { timers: 2, frames: 1, listeners: 1, nodes: 1 });

  scope.stop();
  assert.deepEqual(scope.active(), { timers: 0, frames: 0, listeners: 0, nodes: 0 });
  assert.deepEqual(harness.pending(), { timeouts: 0, intervals: 0, frames: 0 });
  assert.equal(listening.count(), 0);
  assert.equal(removed, 1, "a coin still in flight leaves with the surface");

  // A callback that lands after the stop cannot resurrect anything.
  assert.equal(scope.after(() => undefined, 1), 0);
  assert.equal(scope.raf(() => undefined), 0);
  assert.equal(scope.every(() => undefined, 1), 0);
  scope.on(listening.target, "click", () => undefined);
  assert.deepEqual(scope.active(), { timers: 0, frames: 0, listeners: 0, nodes: 0 });
  assert.equal(listening.count(), 0, "a listener attached after the stop is never attached");
  let lateRemoved = 0;
  scope.own({
    remove() {
      lateRemoved += 1;
    },
  });
  assert.equal(lateRemoved, 1, "a node handed to a stopped scope is removed at once");

  scope.stop();
  assert.equal(removed, 1, "stopping twice is safe and does not re-remove");
  assert.equal(scope.stopped, true);
});

test("clear and the disposers are idempotent, so a double teardown cannot double-remove", () => {
  const harness = fakeHost();
  const listening = fakeTarget();
  const scope = new FeelScope(harness.host);
  const id = scope.after(() => undefined, 220);
  scope.clear(id);
  scope.clear(id);
  scope.clear(null);
  scope.clear(undefined);
  scope.clear(0);
  assert.equal(scope.active().timers, 0);

  const off = scope.on(listening.target, "pointermove", () => undefined);
  off();
  off();
  assert.equal(listening.count(), 0);
  assert.equal(scope.active().listeners, 0);

  let removed = 0;
  const release = scope.own({
    remove() {
      removed += 1;
    },
  });
  release();
  release();
  assert.equal(removed, 1);
  scope.stop();
});

test("the gate's own leak check: 20 mounts and unmounts leave 0 timers, 0 frames, 0 listeners and 0 nodes", () => {
  const baseline = feelActive();
  const harness = fakeHost();
  const listening = fakeTarget();
  const listenersBefore = listening.count();
  let nodesRemoved = 0;

  for (let cycle = 0; cycle < 20; cycle += 1) {
    const scope = new FeelScope(harness.host);
    mountPresses(listening.target, scope, () => undefined);

    // A press, armed and stepping, with the window listeners a live hold adds.
    scope.on(listening.target, "pointermove", () => undefined);
    scope.on(listening.target, "pointerup", () => undefined);
    scope.on(listening.target, "pointercancel", () => undefined);
    scope.on(listening.target, "keydown", () => undefined);
    scope.after(() => undefined, 220);
    scope.after(() => undefined, 650);
    // The click swallow's fallback, and a frame.
    scope.after(() => undefined, 400);
    scope.raf(() => undefined);
    // A coin mid-flight.
    scope.own({
      remove() {
        nodesRemoved += 1;
      },
    });

    // Real traffic over the delegated listeners while all that is outstanding.
    listening.emit("pointerdown", { button: 0 });
    listening.emit("keydown", { key: "Escape" });

    assert.equal(scope.active().timers, 3, `cycle ${cycle}: three timers outstanding`);
    assert.equal(scope.active().listeners, 7, `cycle ${cycle}: three delegated plus four for the hold`);

    // The unmount.
    scope.stop();
  }

  const after = feelActive();
  assert.deepEqual(
    { scopes: after.scopes - baseline.scopes, timers: after.timers, frames: after.frames, listeners: after.listeners, nodes: after.nodes },
    { scopes: 0, timers: 0, frames: 0, listeners: 0, nodes: 0 },
    "feelActive() is the countable bxActive(): zero on every count",
  );
  assert.deepEqual(harness.pending(), { timeouts: 0, intervals: 0, frames: 0 }, "the host has nothing left scheduled");
  assert.equal(listening.count(), listenersBefore, "the same listener count as before the 20 cycles");
  assert.equal(nodesRemoved, 20, "every coin left with its surface");
});

test("feelActive counts across every live scope and forgets the stopped ones", () => {
  const baseline = feelActive();
  const harness = fakeHost();
  const one = new FeelScope(harness.host);
  const two = new FeelScope(harness.host);
  one.after(() => undefined, 1);
  two.raf(() => undefined);
  const now = feelActive();
  assert.equal(now.scopes - baseline.scopes, 2);
  assert.equal(now.timers - baseline.timers, 1);
  assert.equal(now.frames - baseline.frames, 1);
  one.stop();
  two.stop();
  const end = feelActive();
  assert.equal(end.scopes - baseline.scopes, 0);
  assert.equal(end.timers, 0);
  assert.equal(end.frames, 0);
});
