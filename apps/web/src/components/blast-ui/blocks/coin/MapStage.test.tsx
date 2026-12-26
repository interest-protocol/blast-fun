import assert from "node:assert/strict";
import test from "node:test";
import { zoomIdentity } from "d3-zoom";
import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import type { Frame } from "./bubble-layout.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BubbleLabel, MapStage } = await import("./MapStage.tsx");

const DRAWN = {};

/** A map in a box of its own width, with one bubble whose words are sized for the page. */
async function mount(t: test.TestContext, transform = zoomIdentity) {
  const before = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!;
  const wide = { current: 0 };
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => wide.current });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    Object.defineProperty(Element.prototype, "clientWidth", before);
  });
  const kept = { current: transform };
  const show = (frame: Frame, width: number) => {
    wide.current = width;
    return act(async () => root.render(<MapStage frame={frame} shape={1} wide={wide} label="Map" transform={kept} drawn={DRAWN}>
      <BubbleLabel r={10} share="12%" />
    </MapStage>));
  };
  return { host, kept, show };
}

test("a map moved to its far side stays in view when the window narrows", async t => {
  // Twice the size, with the right end of a wide map in view.
  const { host, kept, show } = await mount(t, zoomIdentity.translate(-175, -50).scale(2));
  await show({ width: 175, height: 100 }, 875);
  assert.equal(kept.current.x, -175, "inside the wide map");
  await show({ width: 80, height: 100 }, 400);
  assert.deepEqual([kept.current.x, kept.current.k], [-80, 2], "the right end of the narrow map");
  assert.equal(host.querySelector("svg > g")!.getAttribute("transform"), kept.current.toString(), "and it is drawn there");
});

test("words are sized again when only the frame changes", async t => {
  const { host, show } = await mount(t);
  const size = () => Number(host.querySelector("[data-label] text")!.getAttribute("font-size"));
  await show({ width: 100, height: 100 }, 500);
  const before = size() * 5;
  await show({ width: 50, height: 100 }, 500);
  assert.ok(before > 0);
  assert.ok(Math.abs(size() * 10 - before) < .1, "the same words take the same room on the page");
});

test("a window narrowed while the map is held leaves it in view once let go", async t => {
  const { host, kept, show } = await mount(t, zoomIdentity.translate(-175, -50).scale(2));
  await show({ width: 175, height: 100 }, 875);
  const map = host.querySelector("svg")!;
  const mouse = (type: string, clientX: number, target: EventTarget = window) => act(async () => { target.dispatchEvent(testEvent(type, { button: 0, clientX, clientY: 50, view: window })); });
  await mouse("mousedown", 200, map);
  await mouse("mousemove", 190);
  await show({ width: 80, height: 100 }, 400);
  await mouse("mousemove", 180);
  await mouse("mouseup", 180);
  assert.ok(kept.current.x >= -80 && kept.current.x <= 0, `${kept.current.x} is inside the narrow map`);
  assert.equal(host.querySelector("svg > g")!.getAttribute("transform"), kept.current.toString());
});
