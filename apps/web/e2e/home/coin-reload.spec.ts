/** A coin page that is loaded again puts the reader's tab back without React drawing the list twice (its error 418). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COINS, openHome } from "../lib/home.ts";

for (const frame of ["phone", "desktop"] as const) for (const [kind, coin] of [["curve", COINS.MOON!], ["pool", COINS.AUG!]] as const) {
  test(`${frame}: a reload with Trades open keeps the ${kind} coin's list the server sent`, async (t) => {
    const { page } = await openHome(t, { frame, reducedMotion: true, path: "/coin/" + encodeURIComponent(coin.coinType) });
    const trades = page.getByRole("tab", { name: /^Trades/ });
    const row = page.getByRole("list", { name: "Recent trades" }).getByRole("listitem").first();
    await trades.click();
    await row.waitFor();
    const wrong: string[] = [];
    const note = (text: string) => { if (/hydrat|error #4\d\d|did ?n.t match/i.test(text)) wrong.push(text); };
    page.on("console", (message) => note(message.text()));
    page.on("pageerror", (error) => note(error.message));
    await page.reload();
    await row.waitFor();
    assert.equal(await trades.getAttribute("aria-selected"), "true");
    assert.deepEqual(wrong, []);
  });
}
