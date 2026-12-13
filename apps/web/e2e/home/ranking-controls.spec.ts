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
