import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HolderResults } = await import("./HolderResults.tsx");
const { holder } = await import("./HoldersTape.example.tsx");

// Jose, 2026-12-24: "You say show more when there's nothing more".
test("Show more stands under the holders only while a press brings rows the page does not have", async (t) => {
  const panel = document.body.appendChild(document.createElement("div"));
  panel.dataset.activityPanel = "holders";
  // Several screens of holders are below the fold in every case.
  Object.defineProperties(panel, { clientHeight: { value: 430 }, scrollHeight: { value: 5_000 } });
  const moves: unknown[] = [];
  panel.scrollBy = ((move: unknown) => { moves.push(move); }) as typeof panel.scrollBy;
  const root = createRoot(panel);
  t.after(async () => { await act(async () => root.unmount()); panel.remove(); });
  const data = { holders: [holder], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  let reads = 0;
  const draw = (paging: Pick<Parameters<typeof HolderResults>[0], "more" | "loadingMore">) => act(async () =>
    root.render(<HolderResults data={data} isError={false} isPending={false} symbol="AUG" {...paging} />));
  const more = () => [...panel.querySelectorAll("button")].find(button => button.textContent?.includes("Show more"));

  await draw({ more: () => { reads += 1; } });
  await act(async () => more()!.click());
  assert.equal(reads, 1, "the press reads the next holders");
  assert.deepEqual(moves, [{ top: 302, behavior: "instant" }], "and moves on to them");

  await draw({ loadingMore: true });
  assert.equal(more()?.getAttribute("aria-busy"), "true", "the button holds its place while they load");

  await draw({});
  assert.ok(!more(), "every holder is on the page: scrolling reads the rest");
});
