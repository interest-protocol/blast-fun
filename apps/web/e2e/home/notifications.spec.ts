/**
 * The bell and the page it opens (Signals), against the stub's three: Rho's buys of STONE, Snowball's graduation and
 * a call that paid off. The dot comes from the real count, opening the page marks it seen once, and nothing on it
 * moves while it loads.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import { openHome, type Frame } from "../lib/home.ts";

const EMPTY = { from_ms: null, next_cursor: null, read_through: null, trades: [], bonding: [], presales: [], payouts: [], moves: [] };
const URL_SIGNALS = /\/notifications(\?|$)/;

/** Desktop has the bell in its rail; a phone has it under the trader's own face. */
async function pressBell(page: Page, frame: Frame, name: RegExp | string = /^Signals/) {
  if (frame === "desktop") return page.getByRole("link", { name }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: /^Your profile/ }).tap({ timeout: 30_000 });
  await page.getByRole("menuitem", { name }).tap();
}
const row = (page: Page, group: string) => page.locator(`section[aria-label="${group}"] [data-item-index]`).first();

async function openSignals(t: TestContext, frame: Frame, path = "/notifications") {
  const { page } = await openHome(t, { frame, signedIn: true, path });
  return page;
}

test("phone: the bell's dot opens the page, which marks it seen once", async (t) => {
  const page = await openSignals(t, "phone", "/");
  await page.getByRole("button", { name: "Your profile, unread notifications" }).waitFor({ timeout: 30_000 });
  const seen: unknown[] = [];
  page.on("request", (request) => { if (request.method() === "POST" && request.url().includes("/me/notifications/read")) seen.push(request.postDataJSON()); });
  await pressBell(page, "phone", "Signals, unread");
  await page.waitForURL(URL_SIGNALS, { timeout: 90_000, waitUntil: "commit" });
  await row(page, "Buys").getByText("STONE").waitFor({ timeout: 30_000 });
  await page.goBack({ waitUntil: "commit" });
  await page.getByRole("button", { name: "Your profile", exact: true }).waitFor({ timeout: 30_000 });
  assert.deepEqual(seen, [{ through: "103" }]);
});

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: the title and the filters stand still while the page loads`, async (t) => {
    const page = await openSignals(t, frame, "/");
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/social/me/signals*", async (route) => { await held; await route.fallback(); });
    await pressBell(page, frame);
    const tabs = page.getByRole("radiogroup", { name: "Signals shown" });
    await tabs.waitFor({ timeout: 90_000 });
    const boxes = async () => ({ title: await page.getByRole("heading", { level: 1, name: "Signals" }).boundingBox(), tabs: await tabs.boundingBox() });
    const loading = await boxes();
    release();
    await row(page, "Buys").getByText("STONE").waitFor({ timeout: 30_000 });
    assert.deepEqual(await boxes(), loading);
  });
}

test("phone: a person shows only their rows, and a row opens its coin", async (t) => {
  const page = await openSignals(t, "phone");
  await page.getByRole("button", { name: "Rho", exact: true }).tap({ timeout: 90_000 });
  await page.getByText("Last 7 days").waitFor();
  assert.equal(await page.locator('section[aria-label="You"]').count(), 0);
  await row(page, "Buys").getByRole("link").first().tap();
  await page.waitForURL(/\/coin\//, { timeout: 90_000, waitUntil: "commit" });
});

test("phone: following nobody says what to do", async (t) => {
  const page = await openSignals(t, "phone", "/");
  await page.route("**/api/social/me/signals*", (route) => route.fulfill({ json: EMPTY }));
  await pressBell(page, "phone");
  await page.getByRole("link", { name: "Find traders" }).waitFor({ timeout: 90_000 });
});
