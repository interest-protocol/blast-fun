import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, recordAnimations, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useRankLoop } = await import("./use-rank-loop.ts");

function Strip({ ready }: { ready: boolean }) {
  const ranks = Array.from({ length: 10 }, (_, i) => i + 1);
  const strip = useRankLoop(true, ready ? ranks.join("|") : "");
  return <nav ref={strip}>{ranks.map(rank => <span key={rank} data-rank={rank} />)}</nav>;
}

async function withStrip(check: (strip: HTMLElement, positions: () => number[], render: (ready: boolean) => Promise<void>) => Promise<void>) {
  const { all } = recordAnimations();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Strip ready={false} />));
    const strip = host.querySelector("nav")!;
    Object.defineProperties(strip, { clientWidth: { value: 500 }, scrollWidth: { value: 1000 } });
    Array.from(strip.children).forEach((item, index) => {
      item.getBoundingClientRect = () => new window.DOMRect(index * 100, 0, 92, 56);
    });
    await act(async () => root.render(<Strip ready />));
    assert.equal(all.length, 10);
    const positions = () => all.map(animation => Reflect.get(animation, "currentTime") / Number(animation.timing.duration));
    await check(strip, positions, async ready => {
      await act(async () => root.render(<Strip ready={ready} />));
      if (!ready) assert.ok(all.every(animation => animation.playState === "idle"));
    });
  } finally {
    await act(async () => root.unmount());
  }
}

test("Top 10 keeps partial cards across multiple laps and lets the page scroll vertically", () =>
  withStrip(async (strip, positions, render) => {
    const wheel = (deltaX: number, deltaY: number) => strip.dispatchEvent(testEvent("wheel", { deltaX, deltaY, deltaMode: 0 }));
    assert.equal(wheel(2050, 0), false);
    assert.deepEqual(positions(), Array(10).fill(0.05));
    assert.equal(wheel(10, 100), true);
    assert.equal(wheel(-2200, 0), false);
    assert.deepEqual(positions(), Array(10).fill(0.85));
    await render(false);
    assert.equal(wheel(100, 0), true);
    await render(true);
    assert.deepEqual(positions().slice(10), Array(10).fill(0.85));
  }));

test("only clicks stay with the link, including when a drag leaves the row vertically", () =>
  withStrip(async (strip, positions) => {
    const link = document.createElement("a");
    strip.firstElementChild!.append(link);
    let captured: Element | undefined;
    link.setPointerCapture = () => { captured = link; };
    strip.setPointerCapture = () => { captured = strip; };
    strip.hasPointerCapture = () => captured === strip;
    const drag = (type: string, clientX: number, clientY = 0) => link.dispatchEvent(testEvent(type, {
      pointerType: "mouse", pointerId: 7, isPrimary: true, clientX, clientY, button: 0, buttons: 1,
    }));
    drag("pointerdown", 100);
    drag("pointermove", 98, 1);
    assert.equal(captured, link, "a small movement leaves the click with the link");
    drag("pointermove", 60);
    assert.equal(captured, strip);
    assert.deepEqual(positions(), Array(10).fill(0.04));
    assert.ok(strip.hasAttribute("data-dragging"));
    drag("pointercancel", 60);
    assert.equal(strip.hasAttribute("data-dragging"), false);
    drag("pointerdown", 100);
    drag("pointermove", 100, 100);
    assert.equal(captured, strip, "releasing far below the link cancels the click");
    assert.deepEqual(positions(), Array(10).fill(0.04));
    drag("pointerup", 100, 100);
    assert.equal(strip.hasAttribute("data-dragging"), false);
  }));
