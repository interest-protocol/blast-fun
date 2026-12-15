import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_NOTIFICATION_PREFERENCES } from "@blast/core/modules/social/contracts/settings.ts";
import { openHome } from "../lib/home.ts";

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: transaction delay defaults off and saves independently of trade review`, async (t) => {
    const { page } = await openHome(t, { frame, path: "/settings", signedIn: true, theme: frame === "phone" ? "light" : "dark" });
    if (frame === "phone") await page.locator("details#settings-transactions > summary").tap();
    const control = page.getByRole("switch", { name: "Transaction delay" });
    await control.waitFor();
    assert.equal(await control.getAttribute("aria-checked"), "false");
    const writes: boolean[] = [];
    await page.route("**/api/social/me/settings", async (route) => {
      const request = route.request();
      if (request.method() === "PUT") {
        const body = request.postDataJSON();
        assert.deepEqual(Object.keys(body), ["withdrawal_undo"]);
        writes.push(body.withdrawal_undo);
      }
      await route.fulfill({ json: {
        privacy: "public", sharing_since_ms: null, commit_too_coin_type: null, public_portfolio: false,
        explorer: "suiscan", sound: true, blast_mode_confirm_actions: true,
        withdrawal_undo: writes.at(-1) ?? false, notifications: DEFAULT_NOTIFICATION_PREFERENCES,
      } });
    });
    for (const enabled of [true, false]) {
      const saved = page.waitForResponse((response) =>
        response.request().method() === "PUT" && response.url().endsWith("/me/settings"));
      if (frame === "phone") await control.tap();
      else await control.press("Space");
      await saved;
      await page.getByRole("switch", { name: "Transaction delay", checked: enabled }).waitFor();
      assert.equal(await page.getByRole("switch", { name: "Confirm Blast mode trades" }).getAttribute("aria-checked"), "true");
    }
    assert.deepEqual(writes, [true, false]);
  });
}
