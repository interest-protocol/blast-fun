import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { NEW_GRID } = await import("./desktop/example-coins.ts");

/**
 * The card prints how far along the curve a coin is twice: as a figure, and as the short track
 * behind it. The track is drawn in fixed steps, so it can disagree with the figure, and the way
 * it used to disagree was the dangerous one — rounding to the nearest step drew a coin at 97.6%
 * as a completely full bar, the strongest claim the card can make, beside the words "97%".
 */
async function cardAt(progress: number) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<DesktopCoinCard coin={{ ...NEW_GRID[0]!, progress }} onQuickBuy={() => {}} quickBuy={null} />));
  const pill = container.querySelector(".gc-bp");
  const drawn = Number(pill?.querySelector("i")?.getAttribute("data-p"));
  const said = Number((pill?.textContent ?? "").replace("%", ""));
  await act(async () => root.unmount());
  container.remove();
  return { drawn, said };
}

test("the track never claims more than the figure beside it", async () => {
  for (const progress of [0, 12.7, 32, 57, 73.8, 88, 97.6, 99, 99.99, 100]) {
    const { drawn, said } = await cardAt(progress);
    assert.ok(drawn <= said, `at ${progress}% the bar drew ${drawn}% beside the words "${said}%"`);
  }
});

test("only a curve that has actually filled reads as finished, and it does", async () => {
  // A coin whose curve is complete waits in Graduating with progress 100 until it migrates
  // (`advanceLifecycle` sets 10,000 bps for migration_ready too). It has to be distinguishable
  // from one still raising, in both directions: nothing short of complete may draw full, and
  // complete must not be shown four steps short as though it were still going.
  for (const progress of [97.6, 99, 99.6, 99.99]) {
    const { drawn, said } = await cardAt(progress);
    assert.ok(drawn < 100, `at ${progress}% the bar drew full, claiming a raise that is still open`);
    assert.ok(said < 100, `at ${progress}% the figure read ${said}%, claiming a raise that is still open`);
  }
  const complete = await cardAt(100);
  assert.deepEqual(complete, { drawn: 100, said: 100 }, "a filled curve reads filled, bar and figure together");
});


test("every bonding fill step used by the card maps to its painted percentage", () => {
  const css = readFileSync(new URL("./desktop/DesktopCoinCard.module.css", import.meta.url), "utf8");
  for (let fill = 0; fill <= 100; fill += 5) {
    assert.ok(css.includes(`.fill[data-p="${fill}"] { --p: ${fill}%; }`), `missing drawn step for ${fill}%`);
  }
});
