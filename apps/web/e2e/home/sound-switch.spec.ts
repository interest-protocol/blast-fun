import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transform } from "lightningcss";
import { chromium } from "playwright-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Switch } from "../../src/components/blast-ui/kit/Switch.tsx";
import { chromePath } from "../lib/chrome.ts";

// next dev can preserve individual transforms that disappear in the optimized CSS.
test("Sound switch thumbs stay inside their tracks after CSS minification", async (t) => {
  const css = ["blast-ui.css", "kit/kit.css"].map(filename => {
    const code = readFileSync(new URL("../../src/components/blast-ui/" + filename, import.meta.url));
    return transform({ filename, code, minify: true }).code.toString();
  }).join("\n");
  const switches = [false, true].map(defaultChecked => renderToStaticMarkup(
    createElement(Switch, { "aria-label": defaultChecked ? "Sound effects" : "Background music", defaultChecked }),
  )).join("");
  const browser = await chromium.launch({ executablePath: chromePath() });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.setContent(`<!doctype html><style>${css}</style><main data-blast-ui>${switches}</main>`);
  const controls = page.getByRole("switch");
  const insets = () => controls.evaluateAll(buttons => buttons.map(button => {
    const box = button.getBoundingClientRect();
    const thumb = button.querySelector(".k-th")?.getBoundingClientRect();
    if (!thumb) throw new Error("Missing switch thumb");
    return [thumb.left - box.left, thumb.top - box.top, box.right - thumb.right, box.bottom - thumb.bottom].map(Math.round);
  }));
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const positions = await insets();
    assert.deepEqual(positions, [[4, 4, 20, 4], [20, 4, 4, 4]], `off/on insets at ${width}px`);
    for (const control of await controls.all()) {
      await control.hover();
      await page.mouse.down();
      // A held thumb stretches toward the middle and stays 4px from every edge.
      assert.ok((await insets()).flat().every(inset => inset >= 4), `held switch at ${width}px`);
      await page.mouse.up();
    }
  }
});
