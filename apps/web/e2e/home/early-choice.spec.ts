import assert from "node:assert/strict";
import test from "node:test";

import { openHome } from "../lib/home.ts";

/** The server paints Home before its files are there. The files wait here until the press is made. */
for (const [frame, group, choice] of [
  ["desktop", "tab", "Trending"],
  ["desktop", "radio", "Grid"],
  ["phone", "tab", "Trending"],
  ["phone", "radio", "Bonding"],
] as const) {
  test(`${frame}: ${choice} pressed before the page's files arrive opens when they do`, async (t) => {
    const { page } = await openHome(t, { frame, path: "/terms", reducedMotion: true });
    const { promise: pressed, resolve: release } = Promise.withResolvers<void>();
    t.after(() => release());
    await page.route("**/_next/static/chunks/*.js*", async (route) => { await pressed; await route.continue(); });
    await page.goto("/", { waitUntil: "commit" });
    const control = page.getByRole(group, { name: choice, exact: true }).filter({ visible: true }).first();
    await control.click();
    // Still unanswered, or the files were not held back and this would prove nothing.
    assert.notEqual(await control.getAttribute(group === "tab" ? "aria-selected" : "aria-checked"), "true");
    release();
    await page.locator(`[role=${group}]:is([aria-selected=true], [aria-checked=true])`, { hasText: choice === "Grid" ? "" : choice }).and(page.getByRole(group, { name: choice, exact: true })).filter({ visible: true }).first().waitFor();
  });
}
