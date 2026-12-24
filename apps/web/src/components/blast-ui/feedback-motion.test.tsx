import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HEIGHT_SETTLE_FLOOR, useFeedbackReveal, useHeightSettle } = await import("./feedback-motion");

function Region({ value }: { value: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useFeedbackReveal(value, ref);
  return <div ref={ref}><input aria-label="Amount" defaultValue="42" /></div>;
}

test("content reveals once per change, preserves inputs, and skips keyboard and reduced motion", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let animations = 0;
  let cancelled = 0;
  t.mock.method(window.HTMLElement.prototype, "animate", () => { animations++; return { cancel() { cancelled++; } }; });
  t.after(async () => { await act(async () => root.unmount()); container.remove(); delete document.documentElement.dataset.blastInput; });
  await act(async () => root.render(<Region value="loading" />));
  const input = container.querySelector("input")!;
  input.focus();
  assert.equal(animations, 0);
  await act(async () => root.render(<Region value="ready" />));
  assert.equal(animations, 1);
  assert.equal(document.activeElement, input);
  assert.equal(input.value, "42");
  await act(async () => root.render(<Region value="ready" />));
  assert.equal(animations, 1);
  document.documentElement.dataset.blastInput = "keyboard";
  await act(async () => root.render(<Region value="sell" />));
  assert.equal(animations, 1);
  assert.equal(cancelled, 1);
  delete document.documentElement.dataset.blastInput;
  t.mock.method(window, "matchMedia", () => ({ matches: true }));
  await act(async () => root.render(<Region value="buy" />));
  assert.equal(animations, 1);
});

let boxHeight = 0;

function Panel({ tab }: { tab: string }) {
  const ref = useHeightSettle<HTMLDivElement>(tab);
  return <div ref={ref}>{tab}</div>;
}

test("a box whose height changes with the tab grows into it, and only when the move is worth seeing", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const frames: unknown[] = [];
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", () => ({ height: boxHeight }) as DOMRect);
  t.mock.method(window.HTMLElement.prototype, "animate", (keyframes: unknown) => { frames.push(keyframes); return { cancel() {} }; });
  t.after(async () => { await act(async () => root.unmount()); container.remove(); delete document.documentElement.dataset.blastInput; });

  boxHeight = 300;
  await act(async () => root.render(<Panel tab="deposit" />));
  assert.deepEqual(frames, [], "nothing moves on the first commit: there is no height to come from");

  boxHeight = 390;
  await act(async () => root.render(<Panel tab="withdraw" />));
  assert.deepEqual(frames, [[{ height: "300px" }, { height: "390px" }]], "the box grows from the height it had");
  assert.equal(container.firstElementChild!.getAttribute("data-height-settling"), "", "and says so while it moves");

  boxHeight = 390 + HEIGHT_SETTLE_FLOOR - 1;
  await act(async () => root.render(<Panel tab="bridge" />));
  assert.equal(frames.length, 1, "a change under the floor is the content settling, not the box moving");

  boxHeight = 300;
  document.documentElement.dataset.blastInput = "keyboard";
  await act(async () => root.render(<Panel tab="deposit" />));
  assert.equal(frames.length, 1, "and from the keyboard the height lands at once");
});

test("a same-tab content resize is the starting height for the next wallet tab", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const frames: unknown[] = [];
  let reportResize = () => {};
  t.mock.method(globalThis, "ResizeObserver", class {
    constructor(observer: () => void) { reportResize = observer; }
    observe() {}
    disconnect() {}
  });
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", () => ({ height: boxHeight }) as DOMRect);
  t.mock.method(window.HTMLElement.prototype, "animate", (keyframes: unknown) => { frames.push(keyframes); return { cancel() {} }; });
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });

  boxHeight = 300;
  await act(async () => root.render(<Panel tab="deposit" />));
  boxHeight = 345;
  reportResize();
  boxHeight = 410;
  await act(async () => root.render(<Panel tab="withdraw" />));
  assert.deepEqual(frames, [[{ height: "345px" }, { height: "410px" }]]);
});
