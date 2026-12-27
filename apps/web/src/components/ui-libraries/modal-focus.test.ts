import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

test("a window holds the page's loops where they are, ends its one-shot motion, and lets both go when it closes", async (t) => {
  const { window } = new JSDOM('<body><div data-blast-ui><main><i id="loop"></i><i id="cue"></i><i id="late"></i></main><div id="sheet"><i id="own"></i></div><div id="second"></div></div></body>');
  const { document } = window;
  const before = { window: globalThis.window, document: globalThis.document, Element: globalThis.Element };
  Object.assign(globalThis, { window, document, Element: window.Element });
  t.after(() => void Object.assign(globalThis, before));
  const at = (id: string) => document.getElementById(id)!;
  const ended: string[] = [];
  const running = (id: string, endTime: number) => ({
    playState: "running", playbackRate: 1, finish: () => void ended.push(id),
    effect: { target: at(id), getComputedTiming: () => ({ endTime }) },
  }) as unknown as Animation;
  document.getAnimations = () => [running("loop", Infinity), running("cue", 200), running("own", Infinity)];
  const { focusModal } = await import("./modal-focus.ts");

  const close = focusModal(at("sheet"))!;
  const held = () => [...document.querySelectorAll("[data-modal-paused]")].map((element) => element.id);
  assert.deepEqual(held(), ["loop"], "the window keeps its own motion");
  assert.deepEqual(ended, ["cue"]);

  at("late").getAnimations = () => [running("late", Infinity)];
  at("late").dispatchEvent(new window.Event("animationstart", { bubbles: true }));
  assert.deepEqual(held(), ["loop", "late"], "a loop that starts behind the window waits too");

  const asked: unknown[] = [];
  at("cue").getAnimations = (options) => (asked.push(options), [running("cue", 100)]);
  at("cue").dispatchEvent(Object.assign(new window.Event("transitionrun", { bubbles: true }), { pseudoElement: "::before" }));
  assert.deepEqual(ended, ["cue", "cue"], "a change behind the window does not play");
  assert.deepEqual(asked, [{ subtree: true }], "generated content's motion too");

  const closeSecond = focusModal(at("second"))!;
  assert.deepEqual(held(), ["loop", "late", "own"]);
  closeSecond();
  assert.deepEqual(held(), ["loop", "late"], "the first window still covers the page");
  close();
  assert.deepEqual(held(), []);
});
