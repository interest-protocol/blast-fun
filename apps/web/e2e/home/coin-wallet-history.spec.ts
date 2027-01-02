import assert from "node:assert/strict";
import test from "node:test";
import { COINS, openHome } from "../lib/home.ts";

for (const frame of ["phone", "desktop"] as const) {
  test(frame + " a trader's name opens what they did in this coin, and closing it leaves the list as it was", async t => {
    const { page } = await openHome(t, { frame, path: "/coin/" + encodeURIComponent(COINS.AUG!.coinType), reducedMotion: true });
    const wallets: string[] = [];
    page.on("request", request => {
      const { pathname } = new URL(request.url());
      if (/\/social\/wallets\/0x[0-9a-f]{64}$/.test(pathname)) wallets.push(pathname);
    });
    const activity = page.getByRole("region", { name: "Trading activity" });
    // A press before the page answers is lost, so wait for the chart it draws once it does.
    await page.locator("[data-kline-plot] canvas").first().waitFor({ state: "attached", timeout: 30_000 });
    if (frame === "phone") await activity.getByRole("tab", { name: /^Trades/ }).click();
    const panel = activity.locator('[data-activity-panel="trades"]');
    const name = panel.locator("li button[aria-expanded]").first();
    await name.waitFor();
    assert.equal(wallets.length, 0, "nobody's history is asked for before they are");
    const amount = page.locator("#coin-trade input[inputmode=decimal]").first();
    if (frame === "desktop") await amount.fill("25");
    await name.scrollIntoViewIfNeeded();
    const place = await name.boundingBox();
    await name.press("Enter");
    const trader = frame === "phone" ? page.getByRole("dialog") : page.getByRole("region", { name: /^Trader / });
    await trader.locator('[aria-busy="true"]').waitFor({ state: "detached" });
    assert.match(await trader.innerText(), /holds now[\s\S]*Bought[\s\S]*Sold/);
    assert.equal(await trader.getByRole("button", { name: /^(Buy|Sell)$/ }).count(), 0);
    assert.equal(wallets.length, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    if (frame === "desktop") await trader.getByRole("button", { name: "Back to trade" }).click();
    else await page.keyboard.press("Escape");
    await trader.waitFor({ state: "hidden" });
    assert.deepEqual(await name.boundingBox(), place);
    if (frame === "desktop") {
      assert.equal(await amount.inputValue(), "25");
      assert.ok(await name.evaluate(e => e === document.activeElement), "focus returns to the name");
    }
  });
}

// Fails if a name pressed down in the table opens its trader above the screen: in a low window the trade box is not pinned.
test("a trader opens where the viewer is, in a low window too", async t => {
  const { page } = await openHome(t, { frame: "desktop", path: "/coin/" + encodeURIComponent(COINS.AUG!.coinType), reducedMotion: true });
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.locator("[data-kline-plot] canvas").first().waitFor({ state: "attached", timeout: 30_000 });
  const name = page.locator('[data-activity-panel="trades"] li button[aria-expanded]').first();
  await name.evaluate(e => e.scrollIntoView({ block: "start" }));
  const place = (await name.boundingBox())!;
  await name.press("Enter");
  const trader = page.getByRole("region", { name: /^Trader / });
  const back = (await trader.getByRole("button", { name: "Back to trade" }).boundingBox())!;
  assert.ok(back.y >= 0 && back.y + back.height <= 650, `its top is on the screen, at ${back.y}`);
  assert.equal((await name.boundingBox())!.y, place.y, "the table stays where it was");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await trader.getByRole("button", { name: "Back to trade" }).click();
  assert.equal((await name.boundingBox())!.y, place.y, "and again once it closes");
});

test("while the trades are not live, saying so covers nobody's name on a phone", async t => {
  const { page } = await openHome(t, { frame: "phone", path: "/coin/" + encodeURIComponent(COINS.AUG!.coinType), reducedMotion: true });
  await page.locator("[data-kline-plot] canvas").first().waitFor({ state: "attached", timeout: 30_000 });
  await page.getByRole("tab", { name: /^Trades/ }).filter({ visible: true }).first().click();
  const panel = page.locator('[data-activity-panel="trades"]');
  await panel.locator("li").first().waitFor();
  const status = panel.locator('span[role="status"]').first();
  await status.filter({ hasText: /Catching up|Reconnecting|offline|Updates|Checking/ }).waitFor();
  const gap = await status.evaluate(label => {
    const name = label.closest("[data-activity-panel]")!.querySelector('li :is(button, a)[href] > span:last-of-type, li button[aria-expanded] > span:last-of-type')!;
    const letters = document.createRange();
    letters.selectNodeContents(name);
    return letters.getBoundingClientRect().top - label.getBoundingClientRect().bottom;
  });
  assert.ok(gap > -4, `the first name starts ${gap}px under the label`);
});
