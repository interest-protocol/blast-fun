/**
 * Sell all through the pretend wallet: from the button above the coins to one receipt, in the desktop drawer and the
 * phone's wallet sheet. Its own rules are in `sell-all-model.test.ts`, `sell-all-run.test.tsx` and `sell-all-send.test.ts`.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { Locator } from "playwright-core";

import { eventually, ignoreClosed, openHome, stub, waitForToast, type Frame, type Home } from "../lib/home.ts";

const HELD = ["AUG", "MOON", "SNOW"];
const POOL = `0x${"1".repeat(64)}`;
const executed = async () => (await stub.trades()).flatMap((each) => each.kind === "execute" ? [each.symbol!] : []).sort();

async function picture(home: Home, name: string) {
  if (process.env.E2E_ARTIFACTS) await home.page.screenshot({ path: join(process.env.E2E_ARTIFACTS, `sell-all-${name}.png`) });
}

/**
 * Cetus' route finder, answering with one pool that pays AUG's price in the stub (its $148K cap at $3.20 a SUI),
 * rounded down so the server never finds less. The harness has it away (`lib/home.ts`), and then the button names no
 * amount: it asks nothing of our server.
 */
async function findRoutes({ page }: Home) {
  await page.route((url) => url.hostname === "api-sui.cetus.zone", async (route) => {
    const ask = new URL(route.request().url()).searchParams;
    const from = ask.get("from"), target = ask.get("target"), amount = ask.get("amount") ?? "0";
    const amounts = { amount_in: amount, amount_out: String(BigInt(amount) * 46n / 1_000_000n) };
    await route.fulfill({ json: { code: 200, msg: "", data: {
      request_id: "sell-all", ...amounts,
      paths: [{ id: POOL, provider: "CETUS", from, target, direction: true, fee_rate: "0.0025", published_at: POOL, ...amounts }],
    } } }).catch(ignoreClosed);
  });
}

/** The signed-in Home with its coins open, and the part of the page Sell all shows in. */
async function openCoins(t: TestContext, frame: Frame, { routes = false } = {}): Promise<Readonly<{ home: Home; coins: Locator; page: Locator }>> {
  const home = await openHome(t, { frame, signedIn: true });
  if (routes) await findRoutes(home);
  await home.live();
  if (frame === "desktop") {
    await home.page.locator('[data-header-balance="ready"]').waitFor();
    await home.page.keyboard.press("p");
    const drawer = home.page.locator("#pf-sheet");
    await drawer.waitFor();
    return { home, coins: drawer, page: drawer };
  }
  await home.page.locator("header .mp").click();
  const coins = home.page.locator("#wl-sheet");
  await coins.waitFor();
  return { home, coins, page: home.page.locator("#sell-all-sheet") };
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Sell all sells every ticked coin with one wallet window, and says it once`, async (t) => {
    const { home, coins, page } = await openCoins(t, frame, { routes: true });
    await coins.getByRole("button", { name: /^Sell all for ~\$[\d,.]+[KM]?$/ }).waitFor();
    await picture(home, `${frame}-button`);
    await coins.getByRole("button", { name: /^Sell all/ }).click();
    const list = page.getByRole("list", { name: "Coins to sell" });
    for (const coin of HELD) await list.getByText(coin, { exact: true }).waitFor();
    for (const box of await list.getByRole("checkbox").all()) if (!(await box.isChecked())) await box.click();
    const sell = page.getByRole("button", { name: "Sell 3 coins" });
    await sell.waitFor();
    await picture(home, `${frame}-list`);
    await sell.click();
    await home.wallet.next();
    await picture(home, `${frame}-signing`);
    await home.wallet.approve();
    await waitForToast(home.page, /Sold 3 coins\s+for\s+[1-9][\d,.]*[KM]?\s*SUI/);
    await picture(home, `${frame}-sold`);
    assert.equal(home.wallet.requests().length, 1);
    assert.deepEqual(await executed(), HELD);
    assert.equal(await home.page.locator("[data-sonner-toast]").filter({ visible: true, hasText: /^Sold / }).count(), 1, "one receipt for all of them");
  });
}

test("desktop: a no in the wallet sells nothing, keeps the ticks and lets the trader press again", async (t) => {
  const { home, page } = await openCoins(t, "desktop");
  await page.getByRole("button", { name: /^Sell all/ }).click();
  const sell = page.getByRole("button", { name: /^Sell \d coins?$/ });
  await sell.waitFor();
  const words = await sell.innerText();
  await sell.click();
  await home.wallet.next();
  await home.wallet.reject();
  await eventually(async () => await sell.isEnabled() && await sell.innerText() === words, "the button to be back");
  assert.deepEqual(await executed(), []);
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: a coin our server priced and the sale then refuses comes back at its new price, and sells at that`, async (t) => {
    // Without Cetus' routes every price here is our server's.
    const { home, coins, page } = await openCoins(t, frame);
    await coins.getByRole("button", { name: /^Sell all/ }).click();
    const list = page.getByRole("list", { name: "Coins to sell" });
    const row = list.getByRole("listitem").filter({ has: home.page.getByText("AUG", { exact: true }) });
    const gets = async () => (await row.innerText()).match(/([\d,.]+)\s*SUI/)?.[1] ?? null;
    for (const coin of HELD) await list.getByText(coin, { exact: true }).waitFor();
    const sell = page.getByRole("button", { name: "Sell 3 coins" });
    await sell.waitFor();
    await eventually(async () => await gets() !== null, "AUG's first price");
    const before = Number(await gets());

    await stub.tick({ symbol: "AUG", capPct: -20 });
    await sell.click();
    await home.wallet.next();
    await home.wallet.approve();
    await eventually(async () => (await executed()).join() === "MOON,SNOW", "the two others to be sold");

    await eventually(async () => {
      const now = Number(await gets());
      return now > 0 && now < before * 0.85 && now > before * 0.75;
    }, "AUG's new price on its row");
    const box = row.getByRole("checkbox");
    assert.equal(await box.isChecked(), false, "a refused coin waits for the trader");
    assert.match(await row.innerText(), /Price moved/);
    await picture(home, `${frame}-refused`);

    // The receipt of the first sale stands over the list on a phone until it leaves.
    await home.page.locator("[data-sonner-toast]").filter({ visible: true, hasText: /^Sold / }).waitFor({ state: "hidden", timeout: 20_000 });
    await box.click();
    await page.getByRole("button", { name: "Sell 1 coin", exact: true }).click();
    await home.wallet.next();
    await home.wallet.approve();
    await eventually(async () => (await executed()).join() === HELD.join(), "AUG sold at the new price");
    assert.equal(home.wallet.requests().length, 2, "one wallet window for each press");
  });
}

test("desktop: Escape while the wallet asks closes the drawer, and the sale still says how it ended", async (t) => {
  const { home, page } = await openCoins(t, "desktop");
  await page.getByRole("button", { name: /^Sell all/ }).click();
  await page.getByRole("button", { name: /^Sell \d coins?$/ }).click();
  await home.wallet.next();
  await home.page.keyboard.press("Escape");
  await page.waitFor({ state: "hidden" });
  await home.wallet.approve();
  await waitForToast(home.page, /Sold \d coins?\s+for/);
  assert.equal(home.wallet.requests().length, 1);
});

test("desktop: P opens the portfolio on a coin's page too", async (t) => {
  const { home, coins } = await openCoins(t, "desktop");
  await coins.locator('.pf-r[data-pt="SNOW"] a.pf-c').click();
  await home.page.waitForURL(/SNOW|snow/i);
  await coins.waitFor({ state: "hidden" });
  await home.page.locator('[data-header-balance="ready"]').waitFor();
  await home.page.keyboard.press("p");
  await coins.getByRole("button", { name: /^Sell all/ }).waitFor();
  await picture(home, "coin-page");
});
