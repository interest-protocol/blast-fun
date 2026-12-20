import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome } from "../lib/home.ts";

test("desktop: Home controls keep their shortcuts in the Hotkeys dialog", async (t) => {
  const { page, row, live } = await openHome(t, { frame: "desktop" });
  await row("MOON").waitFor();
  await live({ scope: "home_lanes" });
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

  const homeControls = page.locator('.hm-lhd, [data-header-money], [data-shell-rail], [data-desktop-corner]');
  assert.equal(await homeControls.locator(".k-key, kbd").count(), 0);

  await body.press("/");
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  const hotkeysButton = search.getByRole("button", { name: "Hotkeys", exact: true });
  await hotkeysButton.waitFor();
  assert.equal(await hotkeysButton.locator(".k-key").count(), 0);
  await hotkeysButton.click();
  await guide.getByRole("button", { name: "Launches hotkey, Q. Change" }).waitFor();
});
