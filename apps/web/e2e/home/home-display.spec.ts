import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Home keeps one row height per mode, remembers Focus and loads Top 10 on demand`, async (t) => {
    const { page, row, live } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    const rankings = page.getByRole("navigation", { name: "Top 10 trending coins" });
    const check = async (expected: number) => {
      for (const width of frame === "phone" ? [320, 390] : [1054, 1280, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await row("MOON").waitFor();
        await page.locator(`[data-density="${expected === 72 ? "standard" : "focus"}"]`).waitFor({ state: "attached" });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        // A streamed fallback can detach on reload. Collect the entire sample in one frame.
        const sample = await page.waitForFunction(({ phone, height }) => {
          const selector = phone ? "[data-phone-home] [data-list-row]" : ".lane-col .k-qb";
          const heights = [...document.querySelectorAll(selector)].slice(0, 6).map((item) => item.getBoundingClientRect().height);
          return heights[0] === height ? heights : null;
        }, { phone: frame === "phone", height: expected });
        const heights = await sample.jsonValue();
        assert.ok(heights);
        assert.ok(heights.length >= 3, `missing rows at ${width}px`);
        assert.deepEqual([...new Set(heights)], [expected], `row heights at ${width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
    };
    await live({ scope: "home_lanes" });
    await check(72);
    assert.equal(await rankings.count(), 0);
    const profile = page.locator("button[data-header-profile]:visible").first();
    assert.equal(await page.getByRole("button", { name: "Display", exact: true }).count(), 0);
    await profile.click();
    const shortcuts = page.getByRole("menuitem", { name: "Keyboard shortcuts", exact: true });
    const display = page.getByRole("menuitem", { name: "Display", exact: true });
    await display.waitFor();
    if (frame === "desktop") {
      assert.equal(await display.getAttribute("aria-keyshortcuts"), "D");
      await shortcuts.click();
      const guide = page.getByRole("dialog", { name: "Hotkeys", exact: true });
      await guide.getByRole("button", { name: "Display hotkey, D. Change" }).waitFor();
      await page.keyboard.press("Escape");
      await guide.waitFor({ state: "hidden" });
      await page.keyboard.press("d");
      await page.getByRole("radio", { name: "Standard", checked: true }).waitFor();
      await page.keyboard.press("Escape");
      await profile.click();
    } else {
      assert.equal(await shortcuts.count(), 0);
    }
    await display.click();
    await page.getByRole("radio", { name: "Focus", exact: true }).click();
    await page.keyboard.press("Escape");
    await check(64);
    await page.reload();
    await live({ scope: "home_lanes" });
    await check(64);
    const toggle = page.getByRole("button", { name: "Top 10", exact: true });
    await toggle.click();
    await rankings.getByRole("link").nth(9).waitFor();
    assert.equal(await rankings.getByRole("link").count(), 10);
    await toggle.click();
    await rankings.waitFor({ state: "detached" });
  });
}
