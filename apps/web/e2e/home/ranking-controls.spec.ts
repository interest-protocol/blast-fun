import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome, stub } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: pause holds ranking through a trade, resume shows arrivals`, async (t) => {
    const home = await openHome(t, { frame, autoTicker: false, reducedMotion: true });
    const moon = home.row("MOON");
    await moon.waitFor();
    await home.live();
    const { page } = home;
    await page.getByRole("button", { name: "Pause ranking" }).click();
    const resume = page.getByRole("button", { name: "Resume ranking" });
    assert.equal(await resume.getAttribute("aria-pressed"), "true");
    const comet = page.getByRole("link", { name: /Comet/ }).first();
    await stub.addCoin({ lane: "new", symbol: "COMET", name: "Comet" });
    await stub.emitTrade({ symbol: "MOON", side: "buy", sui: 5 });
    await moon.locator('[data-side="buy"]').first().waitFor();
    assert.equal(await comet.isVisible(), false);
    if (frame === "desktop") {
      await page.getByRole("button", { name: "Filters for Bonding" }).click();
      const dialog = page.getByRole("dialog", { name: "Filters for Bonding" });
      await dialog.getByLabel("Market cap at least, dollars").fill("10K");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await home.row("SNOW").waitFor();
      assert.equal(await comet.isVisible(), false, "filtering Bonding must not release paused New rows");
    }
    await resume.press("Enter");
    await comet.waitFor();
  });
}

test("phone: filters contain focus and keep an invalid range editable", async (t) => {
  const { page, row } = await openHome(t, { frame: "phone", reducedMotion: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await row("MOON").waitFor();
  const trigger = page.getByRole("button", { name: /^New filters/i });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Filters" });
  await dialog.locator(":focus").waitFor();
  for (const key of ["Shift+Tab", "Tab", "Tab"]) {
    await page.keyboard.press(key);
    await dialog.locator(":focus").waitFor();
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches(".hm-flt"));
  await trigger.press("Enter");
  await dialog.locator(":focus").waitFor();
  const max = dialog.getByLabel("Max", { exact: true });
  await dialog.getByLabel("Min", { exact: true }).fill("100K");
  await max.fill("10K");
  await dialog.getByRole("button", { name: "Apply" }).click();
  assert.equal(await dialog.getByRole("alert").innerText(), "Max must be at least $100K");
  assert.ok(await max.evaluate(el => el === document.activeElement));
  await max.fill("200K");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches(".hm-flt"));
});

test("desktop: launch filters align with the toolbar and reject an inverted range", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await row("MOON").waitFor();
  const toolbar = page.locator(".hm-lhd:visible");
  const height = await toolbar.locator(".hm-tabs").evaluate(el => el.getBoundingClientRect().height);
  const filters = toolbar.getByRole("group", { name: "Filter launches" });
  for (const name of ["Following", "Positions"]) {
    const button = filters.getByRole("button", { name, exact: true });
    assert.equal(await button.evaluate(el => el.getBoundingClientRect().height), height);
  }
  await page.getByRole("button", { name: "Filters for New" }).click();
  const dialog = page.getByRole("dialog", { name: "Filters for New" });
  await dialog.getByLabel("Market cap at least, dollars").fill("100K");
  const max = dialog.getByLabel("Market cap at most, dollars");
  await max.fill("10K");
  assert.equal(await dialog.getByRole("alert").innerText(), "Max must be at least $100K");
  await max.fill("200K");
  await dialog.getByRole("alert").waitFor({ state: "detached" });
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Home keeps full launch symbols clear of figures and actions`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, autoTicker: false, reducedMotion: true });
    const { page } = home;
    await home.row("MOON").waitFor();
    await home.live();
    const tickerFor = (symbol: string) => page.locator(".lr2-l1 > b, .lr-l1 > .lr-tk").filter({ hasText: symbol, visible: true }).first();
    const short = "LIME";
    const longest = "SUPERCYCLECOMMUNITYTOKEN2026SUIX";
    for (const symbol of [short, "MOONWHALES", longest]) {
      await stub.addCoin({ lane: "new", symbol, name: "Global Community", cap: 123400 });
      await tickerFor(symbol).waitFor();
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const width of frame === "phone" ? [407, 390, 320] : [1414, 1210, 768]) {
      await page.setViewportSize({ width, height: 844 });
      for (const symbol of [short, "MOONWHALES", longest]) {
        const size = await tickerFor(symbol).evaluate((ticker) => {
          const row = ticker.closest(".k-row")!;
          const figures = row.querySelector(".lr-end")!.getBoundingClientRect();
          const buy = row.closest(".m-qbw")?.querySelector(".m-qb")?.getBoundingClientRect();
          return {
            clipped: ticker.scrollHeight > ticker.clientHeight || ticker.scrollWidth > ticker.clientWidth + 1,
            lines: Math.round(ticker.clientHeight / parseFloat(getComputedStyle(ticker).lineHeight)),
            overlaps: ticker.getBoundingClientRect().right > figures.left ||
              !!(buy && buy.left < figures.right && buy.top < figures.bottom && buy.bottom > figures.top),
          };
        });
        assert.ok(!size.clipped && !size.overlaps, `${symbol} at ${width}px must be fully readable`);
        assert.ok(size.lines <= (symbol === short ? 1 : symbol === longest ? 3 : 2), `${symbol} wraps to ${size.lines} lines at ${width}px`);
      }
    }
  });
}

test("desktop: enlarged text keeps Home tabs and controls inside the toolbar", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await home.row("MOON").waitFor();
  const { page } = home;
  await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
  for (const width of [1414, 1054, 768]) {
    await page.setViewportSize({ width, height: 900 });
    const outside = await page.locator(".hm-lhd:visible").evaluate((toolbar) => {
      const bounds = toolbar.getBoundingClientRect();
      return Array.from(toolbar.querySelectorAll("button")).filter(button => {
        const rect = button.getBoundingClientRect();
        return rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
      }).map(button => button.getAttribute("aria-label") ?? button.textContent);
    });
    assert.deepEqual(outside, [], `toolbar at ${width}px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
});
