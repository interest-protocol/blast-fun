import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

const { parts: { default: legends }, styles } = await withStyles(() => import("#web/components/blast-ui/blocks/coin/ChartLegend.example.tsx"));

test("the chart's marker filter takes a full tap beside dev activity, alone and with a date", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ viewport: { width: 320, height: 800 }, isMobile: true, hasTouch: true });
  const html = renderToStaticMarkup(<>{legends.map(({ id, render }) => <section key={id}>{render()}</section>)}</>);
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const css of cssOrders(styles)) {
      await showMarkup(page, html, css);
      const hits = await page.getByRole("button", { name: /Show all markers/ }).evaluateAll((buttons) => buttons.map((button) => {
        const box = button.getBoundingClientRect();
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        return [-21.5, 21.5].every(offset => button.contains(document.elementFromPoint(x, y + offset)));
      }));
      assert.deepEqual(hits, [true, true, true], `Both edges of each 44px target should respond at ${width}px`);
    }
  }
});
