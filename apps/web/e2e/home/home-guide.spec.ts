import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Home guide highlights the controls again after Done and Skip`, async (t) => {
    const { page, row } = await openHome(t, { frame, signedIn: true, theme: frame === "phone" ? "light" : "dark" });
    await row("MOON").waitFor();
    await page.locator('[data-header-account] button[aria-label^="Portfolio"]:visible').first().waitFor();
    const profile = page.locator("button[data-header-profile]:visible").first();
    const guide = page.getByRole("dialog", { name: /Home guide/ });
    const open = async () => {
      await profile.click({ timeout: 45_000 });
      await page.getByRole("menuitem", { name: "Home guide" }).click();
      await guide.waitFor();
    };
    const closed = async () => {
      await guide.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.matches("button[data-header-profile]"));
    };
    const check = async (step: number, selector: string) => {
      await guide.getByText(`${step} / 6`, { exact: true }).waitFor();
      const ring = await page.locator("[data-home-spotlight]").boundingBox();
      const card = await guide.boundingBox();
      const action = await guide.getByRole("button", { name: /^(Next|Done)$/ }).boundingBox();
      assert.ok(card && action && action.y >= card.y && action.y + action.height <= card.y + card.height);
      // The guide passes over a control that a fixed bar covers, so any of the kind may be the one it rings.
      const targets = await page.locator(selector + ":visible").evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON() as DOMRect));
      const viewport = page.viewportSize()!;
      assert.ok(card && card.x >= 0 && card.y >= 0 && card.x + card.width <= viewport.width && card.y + card.height <= viewport.height);
      assert.ok(ring && card);
      assert.ok(targets.some((target) => ring.x <= target.x && ring.y <= target.y &&
        ring.x + ring.width >= target.x + target.width && ring.y + ring.height >= target.y + target.height), selector);
      assert.ok(card.y >= ring.y + ring.height || card.y + card.height <= ring.y ||
        card.x + card.width <= ring.x, "guide leaves the highlight clear");
    };
    const first = "button[data-header-profile]";
    await open();
    await check(1, first);
    const next = guide.getByRole("button", { name: "Next" });
    await next.click();
    await check(2, '[aria-label="View"]');
    await next.click();
    await check(3, 'button[aria-label="Positions"]');
    await guide.getByRole("button", { name: "Back" }).click();
    await check(2, '[aria-label="View"]');
    await next.click();
    await next.click();
    await check(4, frame === "phone" ? '[data-phone-home] button[aria-label*="quick buy" i]' : "[data-guide-preset]");
    if (frame === "phone") {
      const covered = await page.locator("[data-home-spotlight]").evaluate(node => {
        const rect = node.getBoundingClientRect();
        return !document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest("button");
      });
      assert.ok(covered, "Buy stays behind the guide");
      await page.setViewportSize({ width: 667, height: 375 });
      // On short phones Launch stage covers part of Buy. Point to the profile menu instead.
      await check(4, "button[data-header-profile]");
      await page.setViewportSize({ width: 667, height: 456 });
      await check(4, '[data-phone-home] button[aria-label*="quick buy" i]');
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await next.click();
    await check(5, '[data-header-account] button[aria-label^="Portfolio"]');
    await next.click();
    await guide.getByText("6 / 6", { exact: true }).waitFor();
    await guide.getByRole("button", { name: "Done" }).click();
    await closed();
    await open();
    await check(1, first);
    await next.click();
    await guide.getByRole("button", { name: "Skip" }).click();
    await closed();
    if (frame === "phone") {
      await page.evaluate(() => window.scrollTo(0, 360));
      await page.setViewportSize({ width: 320, height: 568 });
    }
    await open();
    await check(1, first);
    // Playwright may scroll the page to reveal the menu item before it clicks.
    const scroll = await page.evaluate(() => scrollY);
    await next.click();
    await check(2, '[aria-label="View"]');
    await page.keyboard.press("Escape");
    await closed();
    assert.equal(await page.evaluate(() => scrollY), scroll);
  });
}
