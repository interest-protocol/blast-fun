import assert from "node:assert/strict";
import type { Page } from "playwright-core";

/** Run the same checks in the catalog and against both CSS orders in the contributor suite. */
export async function assertLaunchRowLayout(page: Page) {
  const rows = page.locator(".m-qbw");
  await rows.filter({ hasText: "AUTOBOTS" }).waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of [320, 345, 353, 359, 360, 375, 390, 407, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const rowHeight = await page.evaluate(() => 4 * parseFloat(getComputedStyle(document.documentElement).fontSize));
    const geometry = await rows.evaluateAll((items) => items.map((item) => {
      const ticker = item.querySelector<HTMLElement>(".ticker")!;
      const tile = item.querySelector(".k-tile")!.getBoundingClientRect();
      const cap = item.querySelector(".lr-mc")?.getBoundingClientRect();
      const symbol = ticker.getBoundingClientRect();
      const atom = item.querySelector(".coinPostQuantumLink")?.getBoundingClientRect();
      const buy = item.querySelector(".m-qb")?.getBoundingClientRect();
      const sell = item.querySelector("button[data-card]")?.getBoundingClientRect();
      const box = item.getBoundingClientRect();
      return {
        name: ticker.innerText,
        height: box.height,
        gap: symbol.left - tile.right,
        offset: cap && cap.top + cap.height / 2 - symbol.top - symbol.height / 2,
        lines: symbol.height / parseFloat(getComputedStyle(ticker).lineHeight),
        clipped: ticker.scrollWidth > ticker.clientWidth + 1,
        atom: atom && atom.left >= symbol.right && atom.top < symbol.bottom && atom.bottom > symbol.top,
        capRight: item.querySelector(".lr-end")!.getBoundingClientRect().right,
        buyLeft: buy?.left,
        buyFits: !buy || (buy.width >= 44 && buy.height >= 44 && buy.top >= box.top && buy.bottom <= box.bottom),
        paired: buy && sell && sell.height > 0 && sell.width >= 44 && sell.height >= 44 &&
          sell.right < buy.left && Math.abs(sell.top + sell.height / 2 - buy.top - buy.height / 2) < 1,
        overflow: item.scrollWidth > item.clientWidth + 1,
      };
    }));
    assert.equal(new Set(geometry.map(row => row.height)).size, 1, `${width}px: one height for every row`);
    assert.ok(geometry.every(row => Math.abs(row.height - rowHeight) < 0.5 && row.buyFits), `${width}px: 4rem rows with full Buy targets`);
    assert.ok(geometry.every(row => row.lines <= 1.01 && !row.overflow), `${width}px: no wrapped title or overflow`);
    const linked = geometry.filter(row => row.atom !== undefined);
    assert.equal(linked.length, 3);
    assert.ok(geometry.filter(row => row.name === "MOON").every(row => !row.clipped), `${width}px: full precision preserves short tickers`);
    assert.ok(linked.every(row => row.atom && !row.clipped), `${width}px: AUTOBOTS, LONG and FIRST keep the icon inline: ${JSON.stringify(linked)}`);
    assert.ok(geometry.every(row => row.offset === undefined || Math.abs(row.offset) <= 1),
      `${width}px: names and market caps align: ${JSON.stringify(geometry.filter(row => Math.abs(row.offset ?? 0) > 1))}`);
    assert.ok(linked.every(row => row.gap >= (width >= 360 ? 7 : 5)), `${width}px: leave space between tile and ticker`);
    assert.ok(linked.every(row => row.offset !== undefined && Math.abs(row.offset) <= 1),
      `${width}px: caps stay on the title line with and without a percentage: ${JSON.stringify(linked)}`);
    assert.ok(linked.some(row => row.name === "LONG" && row.paired), `${width}px: separate side-by-side Sell and Buy targets`);
    assert.equal(new Set(linked.map(row => row.capRight)).size, 1, `${width}px: Sell keeps market caps aligned`);
    assert.equal(new Set(linked.map(row => row.buyLeft)).size, 1, `${width}px: Sell keeps Buy in place`);

    const first = rows.filter({ hasText: "FIRST" });
    await first.scrollIntoViewIfNeeded();
    for (const control of [first.locator(".coinPostQuantumLink"), first.locator("[data-press] button")]) {
      assert.ok(await control.evaluate((node) => {
        const { left, top, width, height } = node.getBoundingClientRect();
        return [0.25, 0.5, 0.75].every(y => node.contains(document.elementFromPoint(left + width / 2, top + height * y)));
      }), `${width}px: publication and First buy taps stay separate`);
    }
  }
}
