import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome } from "../lib/home.ts";

test("desktop: Home controls keep their shortcuts in the Hotkeys dialog", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop" });
  await row("MOON").waitFor();
  const tabs = page.getByRole("tablist", { name: "Home lists" });
  const hotkeys = [
    { name: "Trending", key: "W" },
    { name: "Posts", key: "R" },
    { name: "Launches", key: "Q" },
  ];

  for (const { name, key } of hotkeys) {
    const tab = tabs.getByRole("tab", { name: new RegExp(`^${name}`) });
    await tab.hover();
    assert.equal(await tabs.locator(".k-key").count(), 0);
    await tab.focus();
    assert.equal(await tab.evaluate((control) => control.matches(":focus")), true);
    assert.equal(await tabs.locator(".k-key").count(), 0);
    assert.equal(await tab.getAttribute("aria-keyshortcuts"), key);
  }

  assert.equal(await page.locator('.hm-lhd .k-key, nav[aria-label="Main"] .k-key, footer .k-key').count(), 0);

  for (const { name, key } of hotkeys) {
    await page.keyboard.press(key.toLowerCase());
    await tabs.getByRole("tab", { name: new RegExp(`^${name}`), selected: true }).waitFor();
  }

  await page.keyboard.press("?");
  const guide = page.getByRole("dialog", { name: "Hotkeys", exact: true });
  for (const { name, key } of hotkeys) {
    await guide.getByRole("button", { name: `${name} hotkey, ${key}. Change` }).waitFor();
  }

  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  await page.keyboard.press("/");
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  const hotkeysButton = search.getByRole("button", { name: "Hotkeys", exact: true });
  await hotkeysButton.waitFor();
  assert.equal(await hotkeysButton.locator(".k-key").count(), 0);
  await hotkeysButton.click();
  await guide.getByRole("button", { name: "Launches hotkey, Q. Change" }).waitFor();
});
