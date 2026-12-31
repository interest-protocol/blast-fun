/** A profile list keeps its filter while the reader looks at another tab of the same page, and starts fresh on the next visit. */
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
}
