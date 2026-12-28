import assert from "node:assert/strict";
import test from "node:test";

import type { Locator, Page } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

import { assertHomeRowButtons, assertLaunchRowLayout, assertLongTickerLines } from "./fixtures/phone-coin-row.ts";

// Hold each target down, then release outside it so no action runs.
async function assertRowFeedback(page: Page, row: Locator, controls: Locator[]) {
  const fill = () => row.evaluate(node => getComputedStyle(node).backgroundColor);
  const idle = await fill();
  const link = row.locator(".k-row > a");
  for (const target of [link, ...controls]) {
    // Press over the tile, clear of the publication link near the middle.
    await target.hover(target === link ? { position: { x: 20, y: 24 } } : {});
    await page.mouse.down();
    try {
      assert.ok(await target.evaluate(node => node.matches(":active")));
      assert.equal(await fill() !== idle, target === link,
        "Only pressing the coin link highlights the full row behind both trade buttons");
    } finally {
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
    assert.equal(await fill(), idle);
  }
}

/** Buy keeps 44px while the row shrinks with the browser's text: a press on the figures must never reach it, nor Sell, with the keyboard on them or not. */
async function assertFiguresOpenCoin(page: Page) {
  const rows = [["16px", "standard", "4rem"], ["14px", "standard", "4rem"], ["16px", "focus", "3.5rem"], ["14px", "focus", "3.5rem"]] as const;
  for (const [size, density, height, focused] of rows.flatMap((row) => [[...row, false], [...row, true]] as const)) {
    const bought = await page.evaluate(([font, kind, row, focus]) => {
      const main = document.querySelector("main")!;
      document.documentElement.style.setProperty("font-size", font, "important");
      main.parentElement!.dataset.density = kind;
      main.style.setProperty("--launch-height", row);
      return [...main.querySelectorAll<HTMLElement>(".m-qbw .lr-mc")].filter((figure) => {
        const trades = [...figure.closest(".m-qbw")!.querySelectorAll<HTMLElement>("[data-quick-buy], [data-card]")];
        // A focus from a script shows the ring once a key was pressed.
        if (focus) trades.at(-1)?.focus({ focusVisible: true } as FocusOptions);
        figure.scrollIntoView({ block: "center" });
        const { left, right, top, bottom } = figure.getBoundingClientRect();
        return [top + 1, (top + bottom) / 2, bottom - .5].some((y) => document.elementFromPoint((left + right) / 2, y)?.closest("[data-quick-buy], [data-card]"));
      }).map((figure) => figure.closest(".m-qbw")!.textContent);
    }, [size, density, height, focused] as const);
    assert.deepEqual(bought, [], `${size} ${density}${focused ? " focused" : ""}`);
  }
  await page.evaluate(() => {
    const main = document.querySelector("main")!;
    document.documentElement.style.removeProperty("font-size");
    delete main.parentElement!.dataset.density;
    main.style.removeProperty("--launch-height");
  });
}

test("Launches keeps one row height, one Buy size and stable trade targets in either CSS order", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  const { parts, styles } = await withStyles(() => import("../src/components/blast-ui/blocks/home/phone/PhoneCoinRow.example.tsx"));
  const html = renderToStaticMarkup(parts.default.find(row => row.id === "phone-coin-row-states")!.render());
  for (const css of cssOrders(styles)) {
    await showMarkup(page, html, css);
    await assertLaunchRowLayout(page);
    const held = page.locator(".m-qbw").filter({ has: page.getByRole("button", { name: "Sell Long", exact: true }) });
    await assertRowFeedback(page, held, [held.locator(".m-qb"), held.locator("[data-card]"), held.locator(".coinPostQuantumLink")]);
    const first = page.locator(".m-qbw").filter({ hasText: "FIRST" });
    await assertRowFeedback(page, first, [first.locator("[data-press] button")]);
    await page.locator("main").evaluate(main => { main.dataset.phoneHome = ""; });
    await assertHomeRowButtons(page);
    await assertLongTickerLines(page);
    await assertFiguresOpenCoin(page);
  }
});
