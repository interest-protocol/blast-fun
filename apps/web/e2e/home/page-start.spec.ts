import assert from "node:assert/strict";
import test from "node:test";

import { eventually, openHome } from "../lib/home.ts";

test("desktop: a page opened from the menu starts at its top, and Back keeps its place", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  const to = (path: string) => page.locator(`[data-shell-rail] a[href="${path}"]`).first().click();
  const at = () => page.evaluate(() => window.scrollY);
  await home.row("MOON").waitFor();

  await to("/leaderboard");
  await page.waitForURL("**/leaderboard");
  await eventually(() => page.evaluate(() => !document.querySelector('#view [aria-busy="true"]')), "the leaderboard loads");
  // Less than the fixed header: the case Next leaves alone.
  for (const down of [12, 40]) {
    // Back puts the place back over a few frames: a new scroll waits for them.
    await page.waitForTimeout(300);
    await page.evaluate((top) => window.scrollTo(0, top), down);
    assert.equal(await at(), down);
    await to("/");
    await page.waitForURL((url) => url.pathname === "/");
    await home.row("MOON").waitFor();
    assert.equal(await at(), 0, "Home starts at its top");
    await page.goBack();
    await page.waitForURL("**/leaderboard");
    await eventually(async () => await at() === down, async () => `Back keeps the place, not ${await at()} for ${down}`);
  }
});
