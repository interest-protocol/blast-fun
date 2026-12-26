import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { NEW_GRID } = await import("./desktop/example-coins.ts");

async function cardAt(progress: number | null) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const coin = { ...NEW_GRID[0]!, progress };
  await act(async () => root.render(<DesktopCoinCard coin={coin} onQuickBuy={() => {}} quickBuy={null} variant="graduating" />));
  const track = container.querySelector("progress");
  assert.equal(container.querySelector(".gc-img progress"), null);
  const drawn = track ? Number(track.getAttribute("value")) : null;
  const said = track ? Number(track.nextElementSibling?.textContent?.match(/(\d+)%/)?.[1]) : null;
  await act(async () => root.unmount());
  container.remove();
  return { drawn, said };
}

test("the track in the card body matches the displayed bonding value", async () => {
  for (const progress of [0, 12.7, 32, 57, 73.8, 88, 97.6, 99, 99.99, 100]) {
    const { drawn, said } = await cardAt(progress);
    assert.equal(drawn, said, `at ${progress}% the fill and label agree`);
  }
});

test("the last basis point below Bonding still reads below 50%", async () => {
  assert.deepEqual(await cardAt(49.99), { drawn: 49, said: 49 });
  assert.deepEqual(await cardAt(50), { drawn: 50, said: 50 });
});

test("only a curve that has actually filled reads as finished, and it does", async () => {
  // A coin whose curve is complete waits in Graduating with progress 100 until it migrates
  // (`advanceLifecycle` sets 10,000 bps for migration_ready too). It has to be distinguishable
  // from one still raising, in both directions: nothing short of complete may draw full, and
  // complete must not be shown four steps short as though it were still going.
  for (const progress of [97.6, 99, 99.6, 99.99]) {
    const { drawn, said } = await cardAt(progress);
    assert.ok(drawn !== null && drawn < 100, `at ${progress}% the bar drew full, claiming a raise that is still open`);
    assert.ok(said !== null && said < 100, `at ${progress}% the figure read ${said}%, claiming a raise that is still open`);
  }
  const complete = await cardAt(100);
  assert.deepEqual(complete, { drawn: 100, said: 100 }, "a filled curve reads filled, bar and figure together");
});

test("a graduated card has no bonding track", async () => {
  assert.deepEqual(await cardAt(null), { drawn: null, said: null });
});
