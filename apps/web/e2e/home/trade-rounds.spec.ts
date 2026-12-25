/**
 * One-tap trades pressed one after the other, through the pretend wallet: they leave together, as few transactions,
 * and every press ends in words on its own coin. The store's own rules are in `trade-rounds.test.ts`.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { heard, waitForDesktopToolbar, openHome, stub, waitForToast, type Frame, type Home } from "../lib/home.ts";

type ToastWindow = Window & { heard: typeof heard; toastsSeen?: Set<string> };

async function openBoard(t: TestContext, frame: Frame): Promise<Home> {
  const home = await openHome(t, { frame, signedIn: true });
  if (frame === "desktop") await waitForDesktopToolbar(home.page);
  await home.row("MOON").waitFor();
  await home.live();
  // Ten receipts come and go; this keeps every word they said.
  await home.page.evaluate(`window.heard = ${heard}`);
  await home.page.evaluate(() => {
    const page = window as unknown as ToastWindow;
    const seen = page.toastsSeen = new Set<string>();
    new MutationObserver(() => {
      for (const toast of document.querySelectorAll<HTMLElement>("[data-sonner-toast]")) seen.add(page.heard(toast));
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return home;
}

const said = (home: Home) => home.page.evaluate(() => [...(window as unknown as ToastWindow).toastsSeen ?? []]);
const executed = async () => (await stub.trades()).flatMap((each) => each.kind === "execute" ? [each.symbol!] : []).sort();

async function eventually(check: () => Promise<boolean>, what: string, timeout = 15_000) {
  for (const end = Date.now() + timeout; !(await check());) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Buys SNOW, and presses `coins` while the wallet asks about it: they leave in one transaction, whose window is open at the end. */
async function pressTogether(home: Home, coins: readonly string[]) {
  await home.quickBuy("SNOW");
  await home.wallet.next(15_000);
  for (const coin of coins) await home.quickBuy(coin);
  for (const coin of coins) await eventually(async () => (await said(home)).some((words) => words.startsWith(`Waiting to buy ${coin} for `)), `${coin} to stand in line`);
  await home.wallet.approve();
  await home.wallet.next(15_000);
}

for (const [frame, coins] of [
  // Coins on their curve, almost graduated and graduated.
  ["desktop", ["MOON", "PICO", "HALO", "PLANET", "RAD", "SNOW", "STONE", "GLINT", "AUG", "NIGHT"]],
  ["phone", ["MOON", "PICO", "HALO", "PLANET", "RAD"]],
] as const) {
  test(`${frame}: ${coins.length} quick clicks open few wallet windows, and each coin is bought once`, async (t) => {
    const home = await openBoard(t, frame);
    const start = Date.now();
    for (const coin of coins) await home.quickBuy(coin);
    t.diagnostic(`${coins.length} clicks in ${Date.now() - start} ms`);
    while ((await executed()).length < coins.length) {
      await home.wallet.next(20_000);
      await home.wallet.approve();
      const landed = (await executed()).length;
      await eventually(async () => (await executed()).length > landed || home.wallet.pending().length > 0, "the signed trades on the stub chain");
    }
    t.diagnostic(`${home.wallet.requests().length} wallet windows`);
    assert.ok(home.wallet.requests().length <= Math.ceil(coins.length / 3), `${home.wallet.requests().length} windows for ${coins.length} clicks`);
    assert.deepEqual(await executed(), [...coins].sort(), "each coin was bought once");
    for (const coin of coins) {
      await eventually(async () => (await said(home)).some((words) => words.startsWith(`Bought ${coin} for `)), `a receipt for ${coin}`);
      assert.notEqual(await home.buyButton(coin).getAttribute("aria-busy"), "true", `${coin} can be bought again`);
    }
    await home.expectNoDialog();
  });
}

test("desktop: a click while the wallet asks goes in the next transaction", async (t) => {
  const home = await openBoard(t, "desktop");
  await home.quickBuy("AUG");
  await home.wallet.next(15_000);
  await home.quickBuy("SNOW");
  await home.page.waitForTimeout(2_000);
  assert.equal(home.wallet.requests().length, 1, "no second window over the first");
  assert.equal(await home.buyButton("SNOW").getAttribute("aria-busy"), "true");
  await home.wallet.approve();
  await waitForToast(home.page, /Bought .*AUG/, 15_000);
  await home.wallet.next(15_000);
  await home.wallet.approve();
  await waitForToast(home.page, /Bought .*SNOW/, 15_000);
  assert.deepEqual(await executed(), ["AUG", "SNOW"]);
});

test("desktop: a coin whose price passed its limit drops out, and the other is bought", async (t) => {
  const home = await openBoard(t, "desktop");
  let asked = 0;
  await home.page.route("**/api/social/trades/batch", async (route) => {
    // The first is SNOW's own.
    if (++asked === 2) await stub.advanceCurve("PICO", 500_000_000_000n);
    return route.fallback();
  });
  await pressTogether(home, ["MOON", "PICO"]);
  await waitForToast(home.page, /price moved past your slippage/);
  await home.wallet.approve();
  await waitForToast(home.page, /Bought .*MOON/, 15_000);
  assert.equal(home.wallet.requests().length, 2);
  assert.deepEqual(await executed(), ["MOON", "SNOW"]);
});

test("desktop: a refused window ends every coin in it, and nothing is sent", async (t) => {
  const home = await openBoard(t, "desktop");
  await pressTogether(home, ["MOON", "AUG"]);
  await home.wallet.reject();
  await waitForToast(home.page, /didn.t confirm it/i);
  for (const coin of ["MOON", "AUG"]) await eventually(async () => (await home.buyButton(coin).getAttribute("aria-busy")) !== "true", `${coin} to be free again`);
  await home.page.waitForTimeout(1_500);
  assert.equal(home.wallet.requests().length, 2, "the wallet is not asked again");
  assert.deepEqual(await executed(), ["SNOW"]);
});

test("desktop: a page left while its trades are on their way says how they ended, and sends nothing twice", async (t) => {
  const home = await openBoard(t, "desktop");
  await pressTogether(home, ["MOON", "AUG"]);
  // Sui has the trades, and the page never hears it.
  await home.page.route("**/api/presale/sponsor/*/execute", async (route) => { await route.fetch(); });
  await home.wallet.approve();
  await eventually(async () => (await executed()).length === 3, "both trades on the stub chain");
  await home.page.reload({ waitUntil: "domcontentloaded" });
  await waitForToast(home.page, /Bought .*MOON/, 20_000);
  await waitForToast(home.page, /Bought .*AUG/, 20_000);
  assert.equal(home.wallet.requests().length, 2);
  assert.deepEqual(await executed(), ["AUG", "MOON", "SNOW"]);
});
