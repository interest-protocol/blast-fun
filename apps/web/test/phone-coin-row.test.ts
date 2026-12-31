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

/** Home's row heights, and what its lists leave out there (AppHomeScreen.module.css): Standard, then Focus with its graph, as it starts, and without its quiet line. */
const ROWS = [
  ["standard", "max(4rem, 44px + 1.25rem)", ""],
  ["focus", "6rem", "links"],
  ["focus", "5.5rem", "graph links"],
  ["focus", "5rem", "graph details links"],
] as const;
/** Each of them at both text sizes a phone has. */
const HOME_ROWS = (["16px", "14px"] as const).flatMap((size) => ROWS.map((row) => [size, ...row] as const));

/** A press on the figures must never reach Buy or Sell, whatever the browser's text size, with the keyboard on them or not. */
async function assertFiguresOpenCoin(page: Page) {
  for (const [size, density, height, hide, focused] of HOME_ROWS.flatMap((row) => [[...row, false], [...row, true]] as const)) {
    const bought = await page.evaluate(([font, kind, row, out, focus]) => {
      const main = document.querySelector("main")!;
      document.documentElement.style.setProperty("font-size", font, "important");
      main.parentElement!.dataset.density = kind;
      main.style.setProperty("--launch-height", row);
      main.querySelector<HTMLElement>("[data-lane]")!.dataset.hide = out;
      return [...main.querySelectorAll<HTMLElement>(".m-qbw .lr-mc")].filter((figure) => {
        const trades = [...figure.closest(".m-qbw")!.querySelectorAll<HTMLElement>("[data-quick-buy], [data-card]")];
        // A focus from a script shows the ring once a key was pressed.
        if (focus) trades.at(-1)?.focus({ focusVisible: true } as FocusOptions);
        figure.scrollIntoView({ block: "center" });
        const { left, right, top, bottom } = figure.getBoundingClientRect();
        // From the figure's top to the foot of its digits. The empty rest of its line belongs to Buy.
        return [top + 1, (top + bottom) / 2, top + (bottom - top) * .7].some((y) => document.elementFromPoint((left + right) / 2, y)?.closest("[data-quick-buy], [data-card]"));
      }).map((figure) => figure.closest(".m-qbw")!.textContent);
    }, [size, density, height, hide, focused] as const);
    assert.deepEqual(bought, [], `${size} ${density} ${height}${focused ? " focused" : ""}`);
  }
  await page.evaluate(() => {
    const main = document.querySelector("main")!;
    document.documentElement.style.removeProperty("font-size");
    delete main.parentElement!.dataset.density;
    main.style.removeProperty("--launch-height");
    delete main.querySelector<HTMLElement>("[data-lane]")!.dataset.hide;
  });
}

/** What a finger gets of Buy and Sell: all 44px. */
async function assertWholeTargets(page: Page) {
  for (const [size, density, height, hide] of HOME_ROWS) {
    const heights = await page.evaluate(([font, kind, row, out]) => {
      const main = document.querySelector("main")!;
      document.documentElement.style.setProperty("font-size", font, "important");
      main.parentElement!.dataset.density = kind;
      main.style.setProperty("--launch-height", row);
      main.querySelector<HTMLElement>("[data-lane]")!.dataset.hide = out;
      const seen = [...main.querySelectorAll<HTMLElement>(".m-qbw [data-quick-buy], .m-qbw [data-card]")].filter((node) => node.offsetHeight > 0).map((button) => {
        button.scrollIntoView({ block: "center" });
        const { left, width, top, bottom } = button.getBoundingClientRect();
        let answered = 0;
        for (let y = top + .5; y < bottom; y++) if (button.contains(document.elementFromPoint(left + width / 2, y))) answered++;
        return answered;
      });
      delete main.parentElement!.dataset.density;
      delete main.querySelector<HTMLElement>("[data-lane]")!.dataset.hide;
      main.style.removeProperty("--launch-height");
      document.documentElement.style.removeProperty("font-size");
      return seen;
    }, [size, density, height, hide] as const);
    assert.ok(heights.length > 3);
    assert.ok(heights.every((seen) => seen >= 44), `${size} ${density} ${height}: ${heights}`);
  }
}

/** The browser's own text size, half as large again on the narrowest phone: every row still names its coin beside Buy. */
async function assertNamesAtLargeText(page: Page) {
  const browser = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 24, fixed: 20 } });
  const rows = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    main.style.setProperty("--launch-height", "8rem");
    const seen = [...main.querySelectorAll<HTMLElement>(".m-qbw")].filter((row) => row.querySelector(".m-qb")).map((row) => {
      const box = (selector: string) => row.querySelector(selector)?.getBoundingClientRect();
      const [name, cap, buy, all] = [box(".ticker")!, box(".lr-mc"), box(".m-qb")!, row.getBoundingClientRect()];
      return { coin: row.querySelector(".ticker")!.textContent, whole: row.querySelector(".ticker")!.textContent!.length > 8 || row.querySelector(".ticker")!.scrollWidth <= row.querySelector(".ticker")!.clientWidth + 1, width: Math.round(name.width), font: getComputedStyle(document.documentElement).fontSize,
        apart: name.bottom <= buy.top && (!cap || (cap.top >= name.bottom && cap.bottom <= buy.top + 1)), inside: buy.bottom <= all.bottom + 1 && buy.right <= all.right + 1 };
    });
    main.style.removeProperty("--launch-height");
    return seen;
  });
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
  await browser.detach();
  assert.ok(rows.length > 3 && rows.every((row) => row.font === "24px" && row.whole && row.width >= 24 && row.apart && row.inside), JSON.stringify(rows));
}

test("Launches keeps one row height, one Buy size and stable trade targets in either CSS order", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  const { parts, styles } = await withStyles(() => import("../src/components/blast-ui/blocks/home/phone/PhoneCoinRow.example.tsx"));
  const html = renderToStaticMarkup(parts.default.find(row => row.id === "phone-coin-row-states")!.render());
  for (const css of cssOrders(styles)) {
    await showMarkup(page, `<div data-lane>${html}</div>`, css);
    await assertLaunchRowLayout(page);
    const held = page.locator(".m-qbw").filter({ has: page.getByRole("button", { name: "Sell Long", exact: true }) });
    await assertRowFeedback(page, held, [held.locator(".m-qb"), held.locator("[data-card]"), held.locator(".coinPostQuantumLink")]);
    const first = page.locator(".m-qbw").filter({ hasText: "FIRST" });
    await assertRowFeedback(page, first, [first.locator("[data-press] button")]);
    await page.locator("main").evaluate(main => { main.dataset.phoneHome = ""; });
    await assertHomeRowButtons(page);
    await assertLongTickerLines(page);
    await assertFiguresOpenCoin(page);
    await assertWholeTargets(page);
    await assertNamesAtLargeText(page);
  }
});
