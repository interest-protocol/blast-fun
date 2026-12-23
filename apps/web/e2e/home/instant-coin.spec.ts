import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright-core";

import { openHome, type Frame } from "../lib/home.ts";

const FRAME = "[data-opening-coin]";
const SHOTS = process.env.E2E_SHOTS;

/** Hold the server's answer for a page the router asks for, so its wait can be looked at. */
async function hold(t: TestContext, page: Page, path: string) {
  const gate = Promise.withResolvers<void>();
  t.after(() => gate.resolve());
  await page.route((url) => url.pathname.startsWith(path) && url.searchParams.has("_rsc"), async (route) => {
    await gate.promise;
    await route.fallback().catch(() => undefined);
  });
  return gate.resolve;
}

/** Where the parts a trader reads first sit, in the frame or on the page itself. */
function boxes(page: Page, root: string) {
  return page.locator(root).evaluate((node) => {
    const box = (selector: string) => {
      const found = [...node.querySelectorAll(selector)].find((part) => part.getClientRects().length > 0);
      if (!found) return null;
      const { x, y, width, height } = found.getBoundingClientRect();
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    };
    return {
      mark: box("[data-coin-identity] [data-coin-mark]"), name: box("[data-coin-identity] h1"),
      quote: box("[data-cap-label]"), price: box("[data-cap-price]"), facts: box("[data-header-facts]"),
    };
  });
}

async function openHeld(t: TestContext, frame: Frame, theme: "dark" | "light" = "dark") {
  const home = await openHome(t, { frame, theme, signedIn: true });
  const { page } = home;
  const row = home.row("AUG");
  await row.waitFor({ timeout: 30_000 });
  // The frame's code arrives while Home is idle.
  await page.waitForTimeout(1_500);
  const release = await hold(t, page, "/coin/");
  return { home, page, row, release };
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a pressed coin shows its own page frame before the server answers, and the page lands in place`, async (t) => {
    const { page, row, release } = await openHeld(t, frame);
    const before = await page.evaluate(() => ({ y: scrollY, height: document.documentElement.scrollHeight }));
    await row.getByRole("link").first().click({ noWaitAfter: true });
    const cover = page.locator(FRAME);
    await cover.waitFor({ timeout: 1_000 });
    assert.equal(new URL(page.url()).pathname, "/", "the frame is drawn before the page arrives");
    assert.match(await cover.innerText(), /August/);
    assert.match(await cover.innerText(), /\$148K/);
    assert.deepEqual(await page.evaluate(() => ({ y: scrollY, height: document.documentElement.scrollHeight })), before, "the pressed page keeps its place underneath");
    // A second tap must not reach the row, and its Buy button, under the frame.
    await cover.evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      for (const [across, down] of [[.5, .5], [.9, .3], [.9, .8]] as const) {
        const hit = document.elementFromPoint(x + width * across, y + height * down);
        if (!hit || !node.contains(hit)) throw new Error(`a tap at ${across}, ${down} goes through the frame`);
      }
    });
    await page.waitForTimeout(400);
    const framed = await boxes(page, FRAME);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/instant-${frame}-1-frame.png` });

    release();
    await page.waitForURL(/\/coin\//, { timeout: 60_000 });
    assert.equal(await cover.count(), 0, "the page takes the frame's place in one step");
    const landed = await boxes(page, "#view");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/instant-${frame}-2-page.png` });
    await page.waitForTimeout(3_000);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/instant-${frame}-3-settled.png` });
    t.diagnostic(JSON.stringify({ framed, landed, settled: await boxes(page, "#view") }));
    for (const part of ["mark", "name", "quote", "price"] as const) {
      const [a, b] = [framed[part], landed[part]];
      assert.ok(a && b, `${part} is drawn in both`);
      assert.ok(Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1, `${part} moved: ${JSON.stringify([a, b])}`);
    }
  });
}

test("another press takes the frame away, and the next coin's frame shows only that coin", async (t) => {
  const { home, page, row } = await openHeld(t, "desktop");
  await row.getByRole("link").first().click({ noWaitAfter: true });
  const cover = page.locator(FRAME);
  await cover.waitFor({ timeout: 1_000 });
  await page.getByRole("link", { name: "Home", exact: true }).first().click();
  await cover.waitFor({ state: "detached", timeout: 1_000 });
  await home.row("NIGHT").getByRole("link").first().click({ noWaitAfter: true });
  await cover.waitFor({ timeout: 1_000 });
  const text = await cover.innerText();
  assert.match(text, /NIGHT/);
  assert.doesNotMatch(text, /AUG|August|148K/);
});
