import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { now, row } from "./example-data.ts";

const { window, document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { VestingCarousel, VestingCarouselPending } = await import("./VestingCarousel.tsx");

test("the tiles are as wide while they load as when they arrive: the buttons' column is there from the first frame", async (t) => {
  let content = 900;
  t.mock.getter(window.HTMLElement.prototype, "clientWidth", () => 300);
  t.mock.getter(window.HTMLElement.prototype, "scrollWidth", () => content);
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(async () => root.unmount()));
  const router = { push() {}, replace() {}, prefetch() {} };
  const draw = (tiles: React.ReactNode) => act(async () => root.render(<AppRouterContext value={router as never}>{tiles}</AppRouterContext>));
  const columns = () => container.querySelectorAll(".controls").length;

  await draw(<VestingCarouselPending />);
  assert.equal(columns(), 1);
  // No resize has been reported yet: the first measurement is the carousel's own.
  await draw(<VestingCarousel now={now} rows={[row]} />);
  assert.equal(columns(), 1);
  assert.ok(container.querySelector('[aria-label="Next schedule"]'));
  content = 300;
  await draw(<VestingCarousel key="fits" now={now} rows={[row]} />);
  assert.equal(columns(), 0);
});
