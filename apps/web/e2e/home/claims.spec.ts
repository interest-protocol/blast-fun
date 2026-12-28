import assert from "node:assert/strict";
import { test } from "node:test";

import { creatorClaimsBody, pendingCreatorClaimRow, walletLaunchRewardsBody } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts";
import { openHome, VIEWER } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a launch with fees has one Claim, which asks for its creator rights and the fees at once`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    const asked: string[] = [];
    const rewards = walletLaunchRewardsBody(VIEWER.address, "live", Date.now()) as { launches: { launch_id: string }[] };
    const withFees = rewards.launches[0]!.launch_id;
    const fresh = `0x${"5c".repeat(32)}`;
    await page.route("**/api/social/me/creator-commitment?**", (route) => route.fulfill({ json: { account_commitment: null, check_assignments: false } }));
    await page.route(`**/wallets/${VIEWER.address}/launch-rewards**`, (route) =>
      route.fulfill({ json: { ...rewards, launches: rewards.launches.map((launch) => ({ ...launch, entitled_by: "creator" })) } }));
    await page.route(`**/creator-claims?recipient=${VIEWER.address}**`, (route) =>
      route.fulfill({ json: creatorClaimsBody({ kind: "address", address: VIEWER.address }, Date.now(), [pendingCreatorClaimRow(withFees), pendingCreatorClaimRow(fresh, "325874008:1:2:0")]) }));
    await page.route("**/api/social/me/creator-caps?fees=1", (route) => {
      asked.push(route.request().postDataJSON().launch_id);
      return route.fulfill({ status: 409, json: { error: "nothing_to_claim" } });
    });
    await page.goto("/claims", { waitUntil: "domcontentloaded" });
    const fees = page.getByRole("region", { name: "Claims", exact: true }).getByRole("button", { name: /^Claim: Creator fees/ });
    await fees.waitFor();
    assert.equal(await fees.count(), 1);
    // Only the launch without fees stands under its rights.
    assert.equal(await page.getByRole("region", { name: "Creator rights" }).getByRole("button", { name: /^Claim/ }).count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await fees.click();
    await page.getByText("Claim failed").waitFor();
    assert.deepEqual(asked, [withFees]);
  });
}
