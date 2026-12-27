import assert from "node:assert/strict";
import { test } from "node:test";

import { openQuickBuySettings } from "../lib/quick-buy-settings.ts";
import { openHome, waitForDesktopToolbar } from "../lib/home.ts";

test("desktop: Home controls keep their shortcuts in the Hotkeys dialog", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop" });
  await row("MOON").waitFor();
  await live({ scope: "home_lanes" });
  await waitForDesktopToolbar(page);
  const body = page.locator("body");
  const tabs = page.getByRole("tablist", { name: "Home lists" });
  const guide = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  const hotkeys = [
    { name: "Trending", key: "W" },
    { name: "Theses", key: "E" },
    { name: "Launches", key: "Q" },
  ];

  await body.press("?");
  for (const { name, key } of hotkeys) {
    await guide.getByRole("button", { name: `${name} hotkey, ${key}. Change` }).waitFor();
  }

  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });

  for (const { name, key } of hotkeys) {
    await body.press(key.toLowerCase());
    await tabs.getByRole("tab", { name: new RegExp(`^${name}`), selected: true }).waitFor();
  }

  for (const { name, key } of hotkeys) {
    const tab = tabs.getByRole("tab", { name: new RegExp(`^${name}`) });
    await tab.hover();
    assert.equal(await tabs.locator(".k-key").count(), 0);
    await tab.focus();
    assert.equal(await tab.evaluate((control) => control.matches(":focus")), true);
    assert.equal(await tabs.locator(".k-key").count(), 0);
    assert.equal(await tab.getAttribute("aria-keyshortcuts"), key);
  }

  const homeControls = page.locator('.hm-lhd, [data-header-money], [data-shell-rail], [data-shell-dock]');
  assert.equal(await homeControls.locator(".k-key, kbd").count(), 0);

  await body.press("/");
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  const hotkeysButton = search.getByRole("button", { name: "Hotkeys", exact: true });
  await hotkeysButton.waitFor();
  assert.equal(await hotkeysButton.locator(".k-key").count(), 0);
  await hotkeysButton.click();
  await guide.getByRole("button", { name: "Launches hotkey, Q. Change" }).waitFor();
});

test("desktop: the Buy preset button toggles its window without moving or applying an edit", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", signedIn: true });
  await row("MOON").waitFor();
  await page.locator('[data-header-balance="ready"]').waitFor();
  const dock = page.locator("[data-shell-dock]");
  const preset = dock.getByRole("button", { name: /Buy preset/ });
  const settings = page.getByRole("heading", { name: "Buy preset" });
  const amount = page.getByRole("textbox", { name: /Custom buy amount/ });
  const original = await preset.innerText();
  // Measure layout independently of the shared button's press animation.
  const layout = () => preset.evaluate((button: HTMLButtonElement) => [button.offsetLeft, button.offsetTop, button.offsetWidth, button.offsetHeight]);
  const bounds = await layout();
  await preset.click();
  await settings.waitFor();
  await amount.fill("0.29");
  assert.deepEqual(await layout(), bounds);
  await preset.click();
  await settings.waitFor({ state: "hidden", timeout: 2000 });
  assert.equal(await preset.innerText(), original);
  assert.equal(await preset.getAttribute("aria-expanded"), "false");
  await preset.press("Enter");
  await settings.waitFor();
  assert.equal(await amount.inputValue(), "");
  assert.equal(await preset.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await preset.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("t");
  await settings.waitFor();
  await preset.click();
  await settings.waitFor({ state: "hidden" });
  assert.deepEqual(await layout(), bounds);

  await openQuickBuySettings(page);
  assert.equal(await preset.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Escape");
  await page.locator("button[data-header-profile]:focus").waitFor();
  await preset.click();
  await settings.waitFor();
  await dock.getByRole("img", { name: "SUI" }).click();
  await settings.waitFor({ state: "hidden" });
});

test("desktop: trading dock shortcuts and More keep focus inside the active control", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await row("MOON").waitFor();
  await page.locator('[data-header-balance="ready"]').waitFor();
  const dock = page.locator("[data-shell-dock]");
  const preset = dock.getByRole("button", { name: /Buy preset/ });
  await preset.waitFor();
  await dock.getByText("$3.2000", { exact: true }).waitFor();
  await dock.getByRole("img", { name: "SUI" }).waitFor();
  if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: process.env.E2E_ARTIFACTS + "/dock.png" });
  assert.equal(await preset.getAttribute("aria-keyshortcuts"), "T");
  assert.equal(await dock.getByRole("button", { name: /Open portfolio/ }).getAttribute("aria-keyshortcuts"), "P");
  const press = (key: string) => page.keyboard.press(key);
  const swap = dock.getByRole("button", { name: "Swap", exact: true });
  assert.deepEqual([await swap.getAttribute("aria-keyshortcuts"), await swap.getAttribute("title")], ["S", "Swap (S)"]);
  await swap.click();
  const swapWindow = page.getByRole("dialog", { name: "Swap", exact: true });
  await swapWindow.waitFor();
  await press("Escape");
  await swapWindow.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1024, height: 768 });
  await dock.getByText("$3.2000", { exact: true }).waitFor();
  await press("w");
  const trending = page.getByRole("tab", { name: /^Trending/, selected: true });
  await trending.waitFor();
  await page.keyboard.down("p");
  await page.locator("#pf-sheet").waitFor();
  await page.keyboard.down("p");
  await page.keyboard.up("p");
  assert.ok(await page.locator("#pf-sheet").isVisible());
  await press("Escape");
  await page.locator("#pf-sheet").waitFor({ state: "hidden" });
  await press("t");
  const settings = page.getByRole("heading", { name: "Buy preset" });
  await settings.waitFor();
  await press("Escape");
  await settings.waitFor({ state: "hidden" });
  await preset.and(page.locator(":focus")).waitFor();
  await press("a");
  const account = page.getByRole("menu", { name: "Account" });
  await account.waitFor();
  await press("q");
  await trending.waitFor();
  await press("ArrowDown");
  await account.locator(":focus").waitFor();
  await press("Escape");
  await page.locator("button[data-header-profile]:focus").waitFor();
  await press("o");
  const more = page.getByRole("menu", { name: "More" });
  await more.waitFor();
  if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: process.env.E2E_ARTIFACTS + "/more.png" });
  await press("q");
  await press("/");
  await press("p");
  await trending.waitFor();
  assert.equal(await page.locator("#pf-sheet:visible").count(), 0);
  assert.equal(await page.getByRole("dialog", { name: "Search" }).count(), 0);
  await press("Home");
  await press("ArrowDown");
  await press("ArrowDown");
  await more.getByRole("menuitem", { name: "Send feedback" }).and(page.locator(":focus")).waitFor();
  await press("Enter");
  await page.getByRole("dialog", { name: "Send feedback" }).waitFor();
  await press("Escape");
  await page.locator("[data-more-navigation]:focus").waitFor();
  const sound = page.getByRole("button", { name: "Sound", exact: true });
  const status = page.getByRole("button", { name: /^Service status:/ });
  const box = await status.boundingBox();
  assert.ok(box && box.y > 690 && box.y + box.height <= 768);
  const soundPanel = page.getByRole("dialog", { name: "Sound", exact: true });
  await press("m");
  await soundPanel.waitFor();
  await press("Escape");
  await soundPanel.waitFor({ state: "hidden" });
  await sound.and(page.locator(":focus")).waitFor();
  assert.deepEqual(await status.boundingBox(), box);
  await press("h");
  const panel = page.getByRole("dialog", { name: "Service status" });
  await panel.waitFor();
  await press("q");
  await trending.waitFor();
  await press("Escape");
  await status.and(page.locator(":focus")).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await press("?");
  const guide = page.getByRole("dialog", { name: "Hotkeys" });
  await guide.waitFor();
  if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: process.env.E2E_ARTIFACTS + "/guide.png" });
  for (const binding of ["Service status hotkey, H", "Account menu hotkey, A", "Leaderboard hotkey, R", "Signals hotkey, N", "More menu hotkey, O", "Buy preset hotkey, T", "Blast mode hotkey, B", "Portfolio hotkey, P", "Trending hotkey, W"]) {
    await guide.getByRole("button", { name: binding }).waitFor();
  }
});

for (const [key, path] of [["N", "/notifications"], ["R", "/leaderboard"]] as const) {
  test("desktop: " + key + " opens " + path + " from Home", async (t) => {
    const { page } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
    await waitForDesktopToolbar(page);
    const link = page.locator('a[aria-keyshortcuts="' + key + '"]:visible');
    assert.equal(await link.getAttribute("href"), path);
    await page.keyboard.press(key.toLowerCase());
    await page.waitForURL(url => url.pathname === path);
  });
}

test("desktop: repeat clicks close menus, filters, Sound and service status", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  await page.locator('[data-header-balance="ready"]').waitFor();
  for (const [trigger, panel] of [
    [page.getByRole("button", { name: "Sound", exact: true }), page.getByRole("dialog", { name: "Sound", exact: true })],
    [page.getByRole("button", { name: /^Service status:/ }), page.getByRole("dialog", { name: "Service status" })],
    [page.getByRole("button", { name: "More", exact: true }), page.getByRole("menu", { name: "More" })],
    [page.locator("button[data-header-profile]:visible"), page.getByRole("menu", { name: "Account" })],
    [page.getByRole("button", { name: "Filters for Bonding" }), page.getByRole("heading", { name: "Filters", exact: true })],
  ] as const) {
    // An open panel can hide the page behind it from roles, so the second click goes by place.
    const box = await trigger.boundingBox();
    await trigger.click();
    await panel.waitFor();
    assert.ok(box);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await panel.waitFor({ state: "hidden" });
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  }
});

test("phone: tapping the service dot again, or above the profile menu, closes their panels", async (t) => {
  // The dot shows on a phone only while something is wrong.
  const { page } = await openHome(t, { frame: "phone", signedIn: true, laneMode: "stale" });
  for (const [trigger, panel, covered] of [
    [page.getByRole("button", { name: /^Service status:/ }), page.getByRole("dialog", { name: "Service status" }), false],
    [page.getByRole("button", { name: /^Your profile/ }), page.getByRole("menuitem", { name: "Home guide" }), true],
  ] as const) {
    await trigger.waitFor();
    const box = await trigger.boundingBox();
    assert.ok(box);
    await trigger.tap();
    await panel.waitFor();
    // The profile sheet covers the tab bar, a row of its own over the button: the free page is above it.
    await page.touchscreen.tap(box.x + box.width / 2, covered ? 60 : box.y + box.height / 2);
    await panel.waitFor({ state: "hidden" });
  }
});
