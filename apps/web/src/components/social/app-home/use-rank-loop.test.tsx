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

test("Top 10 keeps partial cards across multiple laps and lets the page scroll vertically", async () => {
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
    const wheel = (deltaX: number, deltaY: number) => strip.dispatchEvent(testEvent("wheel", { deltaX, deltaY, deltaMode: 0 }));
    const positions = () => all.map(animation => Reflect.get(animation, "currentTime") / Number(animation.timing.duration));
    assert.equal(wheel(2050, 0), false);
    assert.deepEqual(positions(), Array(10).fill(0.05));
    assert.equal(wheel(10, 100), true);
    assert.equal(wheel(-2200, 0), false);
    assert.deepEqual(positions(), Array(10).fill(0.85));
    await act(async () => root.render(<Strip ready={false} />));
    assert.ok(all.every(animation => animation.playState === "idle"));
    assert.equal(wheel(100, 0), true);
    await act(async () => root.render(<Strip ready />));
    assert.deepEqual(positions().slice(10), Array(10).fill(0.85));
  } finally {
    await act(async () => root.unmount());
  }
});
