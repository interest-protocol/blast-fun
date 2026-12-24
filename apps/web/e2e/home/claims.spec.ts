import assert from "node:assert/strict";
import { test } from "node:test";

import { creatorClaimsBody, walletLaunchRewardsBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts";
import { openHome, VIEWER } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a second claim type adds shortcuts without moving Launch fees`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    const caps = Promise.withResolvers<void>();
    await page.route("**/api/social/me/creator-commitment?**", (route) =>
      route.fulfill({ json: { account_commitment: null, check_assignments: false } }));
    await page.route(`**/wallets/${VIEWER.address}/launch-rewards**`, (route) =>
      route.fulfill({ json: walletLaunchRewardsBody(VIEWER.address, "live", Date.now()) }));
    await page.route(`**/creator-claims?recipient=${VIEWER.address}**`, async (route) => {
      await caps.promise;
      await route.fulfill({ json: creatorClaimsBody({ kind: "address", address: VIEWER.address }, Date.now()) });
    });
    const fees = page.locator("#claims-fees summary");
    const top = () => fees.evaluate((el) => el.getBoundingClientRect().top);
    let initial: number;
    try {
      await page.goto("/claims", { waitUntil: "domcontentloaded" });
      await fees.getByText(/1\s+to claim/).waitFor();
      await page.getByLabel("Loading creator caps").waitFor({ state: "attached" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      initial = await top();
    } finally {
      caps.resolve();
    }
    const shortcut = page.getByRole("button", { name: "Creator caps 1", exact: true });
    await shortcut.waitFor();
    assert.equal(await top(), initial);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await shortcut.click();
    await page.locator("#claims-caps[open] > summary:focus").waitFor();
  });
}
