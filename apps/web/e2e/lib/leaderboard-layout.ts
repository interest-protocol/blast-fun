import assert from "node:assert/strict";
import type { Page } from "playwright-core";

/** A grid can wrap into a second row without overflowing the viewport. */
export async function assertLeaderboardLayout(page: Page) {
  const title = page.getByText("PnL, all time", { exact: true }).filter({ visible: true }).last();
  const fourth = page.locator('[data-place="4"]');
  await fourth.waitFor();
  // React swaps the shell after the media query changes on a resize.
  if (await page.evaluate(() => window.matchMedia("(min-width: 761px)").matches)) {
    await page.locator("header.bar:visible").waitFor();
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // A phone's list keeps the page gutter on both sides: 1rem, or .75rem under 375px. A wider one is a reading page's column, 67.5rem at most,
  // centred under the header.
  const edges = await fourth.evaluate((node) => {
    const row = node.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const gutter = (innerWidth < 375 ? 0.75 : 1) * rem;
    const bar = [...document.querySelectorAll("header.bar > *")].find(line => line.getClientRects().length);
    const box = bar?.getBoundingClientRect(), padding = bar && getComputedStyle(bar);
    const space = window.matchMedia("(max-width: 760px)").matches
      ? { left: gutter, right: document.documentElement.clientWidth - gutter }
      : { left: box!.left + parseFloat(padding!.paddingLeft), right: box!.right - parseFloat(padding!.paddingRight) };
    const spare = Math.max(0, space.right - space.left - 67.5 * rem) / 2;
    return { left: row.left - space.left - spare, right: row.right - space.right + spare };
  });
  assert.ok(
    Math.abs(edges.left) < 2 && Math.abs(edges.right) < 2,
    `Standings keep their lane at ${page.viewportSize()?.width}px: ${edges.left}px off on the left, ${edges.right}px on the right`,
  );
  const header = await title.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects());
    return {
      lines: rects.length,
      right: rects[0]!.right,
      top: node.getBoundingClientRect().top,
    };
  });
  assert.equal(header.lines, 1, "PnL, all time fits on one line");
  const account = await page
    .getByText("Account", { exact: true })
    .filter({ visible: true })
    .last()
    .boundingBox();
  assert.ok(
    account && Math.abs(account.y - header.top) < 2,
    "Account and PnL share one header row",
  );
  const columns = await fourth.evaluate((node) => {
    const headers = node.previousElementSibling!;
    const phone = window.matchMedia("(max-width: 760px)").matches;
    return ["Account", "Top holdings", "PnL, all time"].map((label, index) => {
      const header = headers.children[index + 1]!;
      const cell = node.children[index + 1]!;
      const heading = header.getBoundingClientRect();
      const value = cell.getBoundingClientRect();
      return {
        label,
        matches: header.textContent === label,
        hidden: phone && index === 1,
        aligned:
          heading.width > 0 &&
          Math.abs(heading.left - value.left) < 2 &&
          Math.abs(heading.right - value.right) < 2,
        collapsed: heading.width === 0 && value.width === 0,
      };
    });
  });
  for (const column of columns) {
    assert.ok(column.matches, column.label + " has its own heading");
    assert.ok(
      column.hidden ? column.collapsed : column.aligned,
      column.label + " heading and values share the same column",
    );
  }
  const row = await fourth.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const pnl = node.querySelector("strong")!.parentElement!.getBoundingClientRect();
    const disclosure = node.querySelector("[data-row-disclosure]")!.getBoundingClientRect();
    return {
      right: pnl.right,
      offset: pnl.top + pnl.height / 2 - (rect.top + rect.height / 2),
      gap: disclosure.left - pnl.right,
    };
  });
  assert.ok(
    Math.abs(row.right - header.right) < 2,
    "PnL values align with the heading",
  );
  assert.ok(Math.abs(row.offset) < 2, "PnL and its timestamp stay centred in the account row");
  assert.ok(row.gap >= 0, "PnL clears the trade disclosure");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
}
