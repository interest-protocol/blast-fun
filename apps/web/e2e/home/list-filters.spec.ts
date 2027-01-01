/** Lists keep their filters while the reader looks elsewhere: profile lists for the visit, Launches' switches for good, as Home's other filters. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome, VIEWER } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Trades set to Sold is still on Sold after a look at Positions`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, path: `/@${VIEWER.callsign}`, reducedMotion: true });
    const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) }).filter({ visible: true }).first();
    const sold = page.getByRole("radiogroup", { name: "Trades shown" }).getByRole("radio", { name: "Sold" });
    await tab("Trades").click({ timeout: 45_000 });
    await sold.click({ timeout: 30_000 });
    await tab("Positions").click();
    await sold.waitFor({ state: "detached" });
    await tab("Trades").click();
    await sold.waitFor();
    assert.equal(await sold.getAttribute("aria-checked"), "true");
    await page.goto(new URL(`/@${VIEWER.callsign}`, page.url()).href + "?again=1", { waitUntil: "domcontentloaded", timeout: 45_000 });
    await tab("Trades").click({ timeout: 45_000 });
    await sold.waitFor({ timeout: 30_000 });
    assert.equal(await sold.getAttribute("aria-checked"), "false", "a new visit starts on All");
  });

  test(`${frame}: Launches' Following is still on after a coin and Home`, async (t) => {
    const { page, row } = await openHome(t, { frame, signedIn: true });
    const following = page.getByRole("group", { name: "Filter launches" }).getByRole("button", { name: "Following" });
    await row("PICO").waitFor({ timeout: 45_000 });
    // The server paints the switches. Home drops the other layout once it answers to a press.
    await page.locator(frame === "desktop" ? "[data-phone-home]" : "[data-desktop-home]").waitFor({ state: "detached", timeout: 30_000 });
    await following.click();
    await row("PICO").waitFor({ state: "detached", timeout: 30_000 });
    // On the picture: Copy and Follow stand after the ticker, at the row's middle.
    await row("MOON").click({ position: { x: 24, y: 24 } });
    await page.waitForURL(/\/coin\//, { timeout: 45_000 });
    await page.getByRole("link", { name: /^(Home|Blast)/ }).filter({ visible: true }).first().click();
    await row("MOON").waitFor({ timeout: 45_000 });
    assert.equal(await following.getAttribute("aria-pressed"), "true");
    assert.equal(await row("PICO").count(), 0);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
    await row("MOON").waitFor({ timeout: 45_000 });
    assert.equal(await row("PICO").count(), 0, "a reload never shows a coin the switch leaves out");
    await following.click();
    await row("PICO").waitFor({ timeout: 30_000 });
  });
}
