import assert from "node:assert/strict";
import test from "node:test";

import { openHome } from "../lib/home.ts";
import { MISSING_LAUNCH_ID } from "../stub/coin-page.ts";

/**
 * Address, its answer and its heading: 404 pages, which Next sends without the page's own HTML, and pages outside the app
 * shell. Not Terms and Privacy: the site builds them ahead without coins, and a link there loads the next page in full.
 */
const PAGES = [
  ["/no-such-page", 404, "Off the board"],
  [`/coin/${MISSING_LAUNCH_ID}`, 404, "Coin not found"],
  ["/coin/no-such-coin", 404, "Coin not found"],
  ["/presale/tools", 200, ""],
  ["/", 200, ""],
] as const;

test("every page brings the coin list, a 404 too", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: "about:blank", signedIn: true, reducedMotion: true });
  const broken: string[] = [];
  page.on("pageerror", (error) => broken.push(`${new URL(page.url()).pathname}: ${error.message}`));
  for (const [path, status, heading] of PAGES) {
    const answer = await page.goto(path, { timeout: 90_000 });
    assert.equal(answer?.status(), status, path);
    if (heading) await page.locator("h1", { hasText: heading }).waitFor();
    const coins = await page.locator("#listed-coins").evaluateAll((all) => all.map((one) => (JSON.parse(one.textContent || "[]") as unknown[]).length));
    assert.ok(coins.length === 1 && coins[0]! > 0, `${path}: ${coins.length} lists, ${coins[0]} coins`);
    assert.equal(await page.getByText("This page couldn’t load").count(), 0, path);
  }
  assert.deepEqual(broken, []);
});
