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
    // Only the catalog draws this two-line row. On a small phone its eight-letter ticker may shorten; Home's own row keeps it whole (`assertHomeRowButtons`).
    const whole = linked.filter(row => width >= 390 || row.name !== "AUTOBOTS");
    assert.ok(linked.every(row => row.atom) && whole.every(row => !row.clipped), `${width}px: AUTOBOTS, LONG and FIRST keep the icon inline: ${JSON.stringify(linked)}`);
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

/** The rows as Home draws them: whatever the preset, every Buy is one line at one size and leaves the coin's ticker whole. */
export async function assertHomeRowButtons(page: Page) {
  const rows = page.locator(".m-qbw").filter({ has: page.locator(".m-qb") });
  for (const width of [320, 345, 358, 360, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const seen = await rows.evaluateAll(items => items.map(item => {
      const button = item.querySelector<HTMLElement>(".m-qb")!;
      const content = document.createRange();
      content.selectNodeContents(button);
      const words = content.getBoundingClientRect();
      // The coin's mark and the words stand on one line, a pixel or two apart at most.
      const spread = (middles: number[]) => Math.max(...middles) - Math.min(...middles);
      const box = button.getBoundingClientRect();
      const ticker = item.querySelector<HTMLElement>(".ticker")!;
      const sell = item.querySelector("button[data-card]")?.getBoundingClientRect();
      return {
        name: ticker.innerText,
        text: button.innerText.trim(),
        size: `${box.width.toFixed(1)}x${box.height.toFixed(1)}`,
        whole: words.left >= box.left && words.right <= box.right && words.height <= box.height,
        lines: spread([...content.getClientRects()].filter(rect => rect.width > 0).map(rect => rect.top + rect.height / 2)) < 8 ? 1 : 2,
        clipped: ticker.innerText.length <= 8 && ticker.scrollWidth > ticker.clientWidth + 1,
        apart: !sell?.width || sell.right < box.left,
      };
    }));
    assert.ok(new Set(seen.map(row => row.text)).size > 3, "the rows cover several presets");
    assert.equal(new Set(seen.map(row => row.size)).size, 1, `${width}px: one Buy size for every preset: ${JSON.stringify(seen)}`);
    assert.ok(seen.every(row => row.whole && row.lines === 1 && row.apart && !row.clipped), `${width}px: one line, apart from Sell, tickers whole: ${JSON.stringify(seen)}`);
  }
}

/** A name never takes a second line: the longest ends in dots on the first. */
export async function assertLongTickerLine(page: Page) {
  const ticker = page.locator(".m-qbw").filter({ has: page.getByRole("button", { name: /^Copy / }) }).locator(".ticker").first();
  await ticker.evaluate(node => { node.textContent = "W".repeat(32); });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const seen = await ticker.evaluate(node => {
      const boxes = [node, node.parentElement!, node.parentElement!.parentElement!];
      return {
        lines: Math.round(node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight)),
        dots: boxes.some(box => box.scrollWidth > box.clientWidth && getComputedStyle(box).textOverflow === "ellipsis"),
      };
    });
    assert.deepEqual(seen, { lines: 1, dots: true }, `${width}px: the longest ticker stays on one line and ends in dots`);
  }
}
