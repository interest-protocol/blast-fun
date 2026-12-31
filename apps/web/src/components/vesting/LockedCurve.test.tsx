import assert from "node:assert/strict";
import { test } from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { now, rows } from "#web/components/blast-ui/blocks/vesting/example-data.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LockedCurve } = await import("#web/components/blast-ui/blocks/vesting/LockedCurve.tsx");

test("the arrow keys read the line month by month", async t => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<LockedCurve rows={rows} nowMs={Number(now)} ticks={3} say={coins => Math.round(coins) + " NOVA"} share={() => "1%"} />));
  const slider = host.querySelector<HTMLElement>('[role="slider"]')!;
  assert.match(slider.getAttribute("aria-valuetext")!, /NOVA locked now$/);
  const press = (key: string) => act(async () => { slider.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true })); });
  await press("ArrowRight");
  const first = slider.getAttribute("aria-valuetext")!;
  assert.match(first, /: \d+ NOVA released, 1% of supply, \d+ NOVA still locked$/);
  await press("ArrowRight");
  assert.notEqual(slider.getAttribute("aria-valuetext"), first);
  await press("Escape");
  assert.match(slider.getAttribute("aria-valuetext")!, /locked now$/);
});
