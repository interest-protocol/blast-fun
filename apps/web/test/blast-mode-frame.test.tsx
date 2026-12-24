import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";
import { createStore } from "zustand/vanilla";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

test("Blast mode's frame runs over the header and the menu on every side, and takes no press from them", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  const { parts: [{ BuyModeBar }, { default: shell }], styles } = await withStyles(() => Promise.all([
    import("../src/components/blast-ui/blocks/home/desktop/BuyMode.tsx"),
    import("../src/components/blast-ui/AppShell.module.css"),
  ]));
  const html = renderToStaticMarkup(<div className={shell.shell}>
    <nav className={shell.rail}><button type="button">Menu</button></nav>
    <div className={shell.deskHeader}><header className="bar"><button type="button">Account</button></header></div>
    <main className={shell.main}><BuyModeBar amount="2" coin="SUI" news={createStore(() => null)} on onExit={() => {}} /></main>
  </div>);
  for (const css of cssOrders(styles)) for (const width of [761, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await showMarkup(page, html, css);
    const seen = await page.evaluate(() => {
      const at = (x: number, y: number) => document.elementFromPoint(x, y);
      const reached = [...document.querySelectorAll("nav button, header button")].map((button) => {
        const { left, top, width: wide, height } = button.getBoundingClientRect();
        return at(left + wide / 2, top + height / 2) === button;
      });
      // The frame lets every press through, so it is asked for only while it does not.
      const frame = [...document.querySelectorAll<HTMLElement>("main > [aria-hidden]")].at(-1)!;
      frame.style.pointerEvents = "auto";
      // The room kept for the scrollbar is no part of the page.
      const [right, bottom] = [document.body.getBoundingClientRect().right - 2, innerHeight - 2];
      const edges = [[1, 1], [right / 2, 1], [right, 1], [right, 32], [1, 32], [right / 2, bottom]].map(([x, y]) => at(x!, y!) === frame);
      return { reached, edges };
    });
    assert.deepEqual(seen, { reached: [true, true], edges: Array(6).fill(true) }, `${width}px`);
  }
});
