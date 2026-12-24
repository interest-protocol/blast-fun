import assert from "node:assert/strict";
import type { Page } from "playwright-core";

/** A grid can wrap into a second row without overflowing the viewport. */
export async function assertLeaderboardLayout(page: Page) {
  const title = page.getByText("PnL, all time", { exact: true }).filter({ visible: true }).last();
  const fourth = page.locator('[data-place="4"]');
  await fourth.waitFor();
  // React swaps the shell after the media query changes on a resize.
  if (await page.evaluate(() => window.matchMedia("(min-width: 761px)").matches)) {
    await page.locator("[data-shell-desk-header] .gut").waitFor();
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const gutters = await fourth.evaluate((node) => {
    const header = document.querySelector("[data-shell-desk-header] .gut");
    const expected = window.matchMedia("(max-width: 760px)").matches
      ? 0.75 * parseFloat(getComputedStyle(document.documentElement).fontSize)
      : header!.getBoundingClientRect().left + parseFloat(getComputedStyle(header!).paddingLeft);
    const row = node.getBoundingClientRect();
    return {
      expected, left: row.left,
      right: document.documentElement.clientWidth - row.right,
    };
  });
  assert.ok(
    Math.abs(gutters.left - gutters.expected) < 2 && gutters.right > 0,
    `Standings aligned with Home at ${page.viewportSize()?.width}px: ${gutters.left}px left, ${gutters.right}px right`,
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
