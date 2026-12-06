import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { fitDock } from "./dock-fit.ts";

test("the dock takes controls back only once the available space genuinely grows", (t) => {
  const { window } = installTestDom();
  const dock = document.createElement("footer");
  const total = document.createElement("div");
  const controls = document.createElement("div");
  dock.style.cssText = "padding: 6px 8px 6px 14px; column-gap: 20px";
  dock.append(total, controls);
  document.body.append(dock);

  let width = 1000;
  let totalWidth = 480;
  const controlsWidth = () => dock.dataset.fit === "links" ? 390 : 450;
  t.mock.method(total, "getBoundingClientRect", () => new window.DOMRect(0, 0, totalWidth, 36));
  t.mock.method(controls, "getBoundingClientRect", () => new window.DOMRect(0, 0, controlsWidth(), 36));
  Object.defineProperties(dock, {
    clientWidth: { get: () => width },
    scrollWidth: { get: () => Math.max(width, totalWidth + controlsWidth() + 42) },
  });

  fitDock(dock);
  assert.equal(dock.dataset.fit, "", "wide dock fits all of its controls");
  width = 970;
  fitDock(dock);
  assert.equal(dock.dataset.fit, "links", "tight dock hides the lowest-priority controls");
  width = 973;
  fitDock(dock);
  assert.equal(dock.dataset.fit, "links", "one spare pixel is not enough to restore them");
  width = 984;
  fitDock(dock);
  assert.equal(dock.dataset.fit, "", "enough spare width restores the controls");

  width = 970;
  fitDock(dock);
  assert.equal(dock.dataset.fit, "links");
  totalWidth = 440;
  fitDock(dock);
  assert.equal(dock.dataset.fit, "", "a compact label can also give the dock room back");
});
