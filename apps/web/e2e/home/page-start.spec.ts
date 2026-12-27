import assert from "node:assert/strict";
import test from "node:test";

import { eventually, openHome } from "../lib/home.ts";

test("desktop: a page opened from the menu starts at its top, and Back keeps its place", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  // Pressed inside the page: Playwright's own click can scroll it first.
  const to = (path: string) => page.locator(`[data-shell-rail] a[href="${path}"]`).first().evaluate((link: HTMLElement) => link.click());
  const at = () => page.evaluate(() => window.scrollY);
  await home.row("MOON").waitFor();

  await to("/leaderboard");
  await page.waitForURL("**/leaderboard");
  await eventually(() => page.evaluate(() => !document.querySelector('#view [aria-busy="true"]')), "the leaderboard loads");
  // The test's list is short: a real one is long enough to scroll.
  await page.evaluate(() => { document.body.style.minHeight = "200vh"; });
  // Less than the fixed header, and further down than it: Next leaves Home alone at both.
  for (const down of [200, 12, 40]) {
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
