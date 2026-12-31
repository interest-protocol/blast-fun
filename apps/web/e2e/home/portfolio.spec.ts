/**
 * The Home portfolio: the desktop header's balance, today's change and portfolio drawer (Main.dc.html `.pf-*`), and the
 * phone wallet sheet's money (Mobile.dc.html `.wl-*`), against the stub's portfolio (MOON, SNOW and AUG with what
 * they cost, 140.1 SUI, 25 USDC, valued at the board's prices) and its trade routes. The stub wallet records each
 * signing request; nothing reaches a chain.
 *
 * The portfolio module (`social/app-home/portfolio`, `usePortfolio`) shares the full portfolio across the
 * desktop board and wallet sheets, prices it live and sells in place; DesktopHome and PhoneHome mount it.
 */
import { openQuickBuySettings } from "../lib/quick-buy-settings.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import type { Locator, Page, Request } from "playwright-core";

import { aggregatorDown, COINS, expectTradeReceipt, openHome, stub, VIEWER, waitForDesktopToolbar, waitForToast } from "../lib/home.ts";
import { STUB_URL } from "../lib/stub.ts";

const totalButton = (page: Page) => page.locator('[data-header-balance="ready"]');
const sheet = (page: Page) => page.locator("#pf-sheet");
const holding = (page: Page, symbol: string) => page.locator(`#pf-sheet .pf-r[data-pt="${symbol}"]`);
const MONEY = /^\$[\d,]+(\.\d\d)?$/;

async function assertEventually(check: () => boolean | Promise<boolean>, what: string, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

type BlinkWindow = Window & { sellBlinks?: number };

/** Counts every moment the named Sell is missing or cannot be pressed, however short. */
async function watchSell(page: Page, label: string) {
  await page.evaluate((name) => {
    const view = window as BlinkWindow;
    view.sellBlinks = 0;
    new MutationObserver(() => {
      const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
      if (!button || button.disabled) view.sellBlinks = (view.sellBlinks ?? 0) + 1;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
  }, label);
}
const sellBlinks = (page: Page) => page.evaluate(() => (window as BlinkWindow).sellBlinks);

/** The requests the page sends to `pattern`, passed on to the stub unchanged. */
async function watch(page: Page, pattern: RegExp): Promise<Request[]> {
  const seen: Request[] = [];
  await page.route(pattern, (route) => {
    seen.push(route.request());
    return route.fallback();
  });
  return seen;
}

/** No dialog but the portfolio sheet itself (a sell or a quick buy from the sheet opens nothing over it). */
async function noOtherDialog(page: Page) {
  const open = page.locator("[role=dialog], [role=alertdialog], dialog[open]").filter({ visible: true }).and(page.locator(":not(#pf-sheet)"));
  assert.equal(await open.count(), 0, `a dialog is open over the sheet: ${await open.first().getAttribute("aria-label").catch(() => "?")}`);
}

async function openSheet(page: Page) {
  await totalButton(page).click({ timeout: 20_000 });
  await sheet(page).waitFor();
}

test("desktop: the total and today's change show; the total button and P open the sheet", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const total = totalButton(home.page);
  await total.waitFor({ timeout: 20_000 });
  assert.match((await total.getAttribute("aria-label")) ?? "", /^Portfolio \$[\d,]+\.\d\d/);
  assert.match(await total.locator("[data-total]").innerText(), /^\$[\d,]+$/);
  assert.match(await total.getAttribute("aria-label") ?? "", /Open portfolio/);
  assert.equal(await total.getAttribute("aria-haspopup"), "dialog");
  assert.equal(await total.getAttribute("aria-expanded"), "false");
  assert.equal(await total.locator("img").count(), 2);
  assert.match(await total.getAttribute("aria-label") ?? "", /SUI balance 140, USDC balance 25/);
  await total.hover();
  await home.page.getByText("Open portfolio", { exact: true }).waitFor();
  await home.page.mouse.move(0, 0);
  for (const key of ["Enter", "Space"]) {
    await total.press(key);
    await sheet(home.page).waitFor();
    assert.equal(await total.getAttribute("aria-expanded"), "true");
    await home.page.keyboard.press("Escape");
    await sheet(home.page).waitFor({ state: "hidden" });
    await eventuallyFocused(home.page, '[data-header-balance="ready"]');
    assert.equal(await total.getAttribute("aria-expanded"), "false");
  }

  await total.click();
  await sheet(home.page).waitFor();
  assert.equal(await home.page.getByRole("heading", { name: "Portfolio" }).count(), 1);
  await home.page.keyboard.press("Escape");
  await sheet(home.page).waitFor({ state: "hidden" });

  await home.page.keyboard.press("p");
  await sheet(home.page).waitFor();
  // × and a click outside close it too, each handing focus back to the balance.
  await sheet(home.page).getByRole("button", { name: "Close portfolio" }).click();
  await sheet(home.page).waitFor({ state: "hidden" });
  await total.click();
  await sheet(home.page).waitFor();
  await home.page.mouse.click(400, 450);
  await sheet(home.page).waitFor({ state: "hidden" });
  await eventuallyFocused(home.page, '[data-header-balance="ready"]');
});

test("desktop: profile and portfolio use the selected palette together", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  const total = totalButton(page);
  await total.waitFor({ timeout: 20_000 });
  const profile = page.locator("button[data-header-profile]:visible");
  const color = (button: Locator) => button.evaluate(el => getComputedStyle(el).backgroundColor);
  const fills = new Set<string>();
  const drawerFills = new Set<string>();
  for (const theme of ["Dracula", "Night Owl", "Sui Coins"]) {
    await profile.click();
    await page.getByRole("menuitem", { name: "Theme", exact: true }).click();
    await page.getByRole("button", { name: theme, exact: true }).click();
    await page.keyboard.press("Escape");
    await page.mouse.move(0, 0);
    await assertEventually(async () => {
      const fill = await color(total);
      return !fills.has(fill) && fill === await color(profile);
    }, theme + " on both account buttons");
    fills.add(await color(total));
    await openSheet(page);
    const drawer = sheet(page);
    const background = await color(drawer);
    assert.ok(!drawerFills.has(background), theme + " on the portfolio drawer");
    drawerFills.add(background);
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
  }
});

test("desktop: wallet actions wait for a verified wallet identity", async (t) => {
  const identity = Promise.withResolvers<void>();
  t.after(() => identity.resolve());
  const home = await openHome(t, { frame: "desktop", signedIn: true, holdWalletIdentity: identity.promise });
  const { page } = home;
  await home.live({ scope: "home_lanes" });

  const balance = page.locator('[data-header-balance="loading"]');
  await balance.waitFor();
  const money = page.locator("[data-header-money]");
  const slots = money.locator("[data-header-balance], [data-header-wallet]");
  const geometry = () => slots.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
  await money.locator("[data-header-wallet]").waitFor();
  const pending = await geometry();
  const dock = page.locator("[data-shell-dock]");
  const loadingCash = dock.getByRole("status", { name: "Loading available balances" });
  await dock.getByRole("button", { name: /Buy preset/ }).waitFor();
  const slot = await loadingCash.evaluate(el => el.getBoundingClientRect().toJSON());
  assert.equal(await dock.getByRole("button", { name: /Open portfolio/ }).count(), 0);
  assert.equal(pending.length, 2);
  // Launch needs no wallet, so it already works there.
  assert.equal(await money.locator("button, a, [tabindex]").and(page.locator(":not([data-header-launch])")).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Deposit", exact: true }).count(), 0);
  await page.keyboard.press("p");
  assert.equal(await balance.count(), 1);
  assert.equal(await sheet(page).count(), 0);

  identity.resolve();
  await totalButton(page).waitFor({ timeout: 25_000 });
  await money.locator("button[data-header-wallet]").press("Enter");
  const menu = page.getByRole("menu", { name: "Account" });
  await menu.getByRole("menuitem", { name: "Profile" }).waitFor();
  await menu.getByRole("menuitemradio", { checked: true }).and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await money.locator("button[data-header-wallet]:focus").waitFor();
  assert.equal(await money.locator("button").count(), 2);
  const ready = await geometry();
  await loadingCash.waitFor({ state: "hidden" });
  const available = dock.getByRole("button", { name: /Open portfolio/ });
  assert.deepEqual(await available.evaluate(el => el.getBoundingClientRect().toJSON()), slot);
  assert.deepEqual(ready.slice(1), pending.slice(1), "wallet fills its skeleton exactly");
  assert.equal(pending[0].width, 204);
  for (const edge of ["right", "top", "bottom"]) {
    assert.equal(ready[0][edge], pending[0][edge], `only the balance's left edge can change (${edge})`);
  }
  await page.keyboard.press("p");
  await sheet(page).getByRole("button", { name: "Deposit", exact: true }).click();
  await sheet(page).getByRole("button", { name: "Copy address" }).click();
  await sheet(page).getByRole("button", { name: "Address copied" }).waitFor();
  assert.equal(await home.readClipboard(), home.wallet.address);
});

test("desktop: with reduced motion the drawer fades without sliding", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await totalButton(home.page).click({ timeout: 20_000 });
  await sheet(home.page).waitFor();
  const motion = await sheet(home.page).evaluate((drawer) => getComputedStyle(drawer).transitionProperty);
  assert.doesNotMatch(motion, /transform|translate/, `the drawer animates only opacity: ${motion}`);
  assert.match(motion, /opacity/);
});

async function eventuallyFocused(page: Page, selector: string) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await page.evaluate((query) => document.activeElement?.matches(query) ?? false, selector)) return;
    await page.waitForTimeout(50);
  }
  assert.fail(`focus never reached ${selector}`);
}

for (const theme of ["dark", "light"] as const) {
  test(`desktop: the Sui holding uses the shared transparent mark in ${theme} mode`, async (t) => {
    const { page } = await openHome(t, { frame: "desktop", theme, signedIn: true });
    const quickBuyMark = totalButton(page).locator("img").first();
    const quickBuySrc = await quickBuyMark.getAttribute("src");
    await openSheet(page);
    const suiTile = holding(page, "SUI").locator(".k-tile");
    const suiMark = suiTile.locator("img[data-ready]");
    await suiMark.waitFor();

    assert.equal(await suiMark.getAttribute("src"), quickBuySrc);
    assert.deepEqual(await suiTile.evaluate(tile => {
      const css = getComputedStyle(tile);
      return { fill: css.backgroundColor, image: css.backgroundImage, size: tile.getBoundingClientRect().width };
    }), { fill: "rgba(0, 0, 0, 0)", image: "none", size: 40 });
    assert.equal(await suiMark.evaluate(image => getComputedStyle(image).objectFit), "contain");

    const usdcMark = holding(page, "USDC").locator("img[data-ready]");
    await usdcMark.waitFor();
    assert.equal(await usdcMark.getAttribute("src"), "/blast-ui/coins/usdc.svg");
    assert.deepEqual(await usdcMark.evaluate(image => ({
      fit: getComputedStyle(image).objectFit,
      fill: getComputedStyle(image.parentElement!).backgroundColor,
    })), { fit: "cover", fill: "rgba(0, 0, 0, 0)" });
  });
}

test("desktop: the Sui holding keeps its placeholder while loading and uses a monogram after failure", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const imageResponse = Promise.withResolvers<void>();
  await page.route("**/blast-ui/coins/sui.svg", async (route) => {
    await imageResponse.promise;
    await route.abort();
  });
  const tile = holding(page, "SUI").locator(".k-tile");
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await openSheet(page);
    await tile.locator("img:not([data-ready])").waitFor();
    assert.notEqual(await tile.evaluate(element => getComputedStyle(element).backgroundImage), "none");
  } finally {
    imageResponse.resolve();
  }
  await tile.getByText("S", { exact: true }).waitFor();
  assert.equal(await tile.locator("img").count(), 0);
  assert.notEqual(await tile.evaluate(element => getComputedStyle(element).backgroundImage), "none");
});

test("desktop: wallet without holdings shows the empty state", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await stub.portfolioEmpty(true);
  await home.page.reload({ waitUntil: "domcontentloaded" });
  const balance = home.page.locator('[data-header-balance="empty"]');
  assert.equal(await balance.locator("[data-total]").innerText({ timeout: 20_000 }), "$0");
  await balance.click();
  await sheet(home.page).locator(".pf-list").getByText("No coins yet", { exact: true }).waitFor({ timeout: 10_000 });
  await sheet(home.page).getByRole("button", { name: "Deposit", exact: true }).click();
  await sheet(home.page).getByRole("button", { name: "Copy address" }).waitFor();
});

test("desktop: Home uses the signing wallet for Quick Buy balances and holdings when the account total differs", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const scopedViews = new Set<string>();
  let otherPortfolioReads = 0;
  const otherAddress = `0x${"ab".repeat(32)}`;
  await page.route(/\/api\/social\/me(?:\/portfolio(?:\?|$)|$)/, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/social/me/portfolio" && url.searchParams.get("wallet") === VIEWER.address) {
      scopedViews.add(url.searchParams.get("view") ?? "full");
      return route.fallback();
    }

    const response = await fetch(new URL(url.pathname + url.search, STUB_URL), {
      headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` },
    });
    const data = await response.json();
    if (url.pathname === "/api/social/me") {
      data.account.wallets.push({ address: otherAddress, kind: "external", linked_at_ms: Date.now() });
    } else {
      otherPortfolioReads += 1;
      data.balances.sui = { atoms: "999000000000", usd: "3196.80" };
      data.balances.usdc = { atoms: "999000000", usd: "999.00" };
      data.coins = [];
    }
    return route.fulfill({ status: response.status, json: data });
  });
  await page.reload({ waitUntil: "domcontentloaded" });

  const wallet = page.getByRole("button", { name: /^Account, active wallet:/ });
  await wallet.getByText(`${VIEWER.address.slice(0, 6)}…${VIEWER.address.slice(-4)}`).waitFor({ timeout: 30_000 });
  assert.equal(await wallet.getAttribute("title"), VIEWER.address);
  await wallet.click();
  const wallets = page.getByRole("menu", { name: "Account", exact: true });
  await wallets.getByRole("menuitemradio", { checked: true }).waitFor();
  await page.keyboard.press("Escape");
  await wallets.waitFor({ state: "hidden" });
  await openQuickBuySettings(page);
  const pay = page.getByRole("radiogroup", { name: "Buy with, sell to" });
  await pay.getByRole("radio", { name: "SUI, balance 140.1" }).waitFor();
  await pay.getByRole("radio", { name: "USDC, balance 25" }).waitFor();
  await page.keyboard.press("Escape");
  await pay.waitFor({ state: "hidden" });
  await openSheet(page);
  await holding(page, "MOON").waitFor();
  assert.doesNotMatch(await sheet(page).innerText(), /3,196\.80|999\.00/, "other wallets stay out of the active portfolio");
  assert.deepEqual(scopedViews, new Set(["summary", "full"]));
  assert.equal(otherPortfolioReads, 0, "Home should only fetch the active wallet");
});

test("desktop: a missing signing identity keeps Deposit accessible and hides unrelated balances", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  await page.route(/\/api\/social\/me\/wallet\?identity=1$/, (route) =>
    route.fulfill({ json: { address: null, signer: "wallet", fee: "sponsored", coins: null, as_of_ms: Date.now() } }));
  await page.reload({ waitUntil: "domcontentloaded" });
  const unavailable = page.locator('[data-header-balance="unavailable"]');
  assert.equal(await unavailable.locator("[data-total]").innerText({ timeout: 20_000 }), "—");
  await page.getByRole("button", { name: "Account", exact: true }).waitFor();
  assert.equal(await page.locator("button[data-header-wallet]:visible").count(), 0);
  await unavailable.click();
  await page.locator("#wal-sheet").getByRole("button", { name: "Copy address" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#wal-sheet").waitFor({ state: "hidden" });
  await openQuickBuySettings(page);
  assert.equal(await page.getByRole("radio", { name: /balance/ }).count(), 0);
});

test("desktop: signed out, the header has no balance and P opens nothing", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("MOON").waitFor();
  assert.equal(await totalButton(home.page).count(), 0);
  await home.page.keyboard.press("p");
  assert.equal(await sheet(home.page).count(), 0);
});

test("desktop: each holding shows its value, what went in and its gain", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await openSheet(home.page);
  for (const symbol of ["AUG", "SNOW", "MOON"]) {
    const row = holding(home.page, symbol);
    await row.waitFor({ timeout: 10_000 });
    assert.match(await row.locator(".pf-val b").innerText(), MONEY, `${symbol} value`);
    assert.match(await row.locator(".pf-val span").innerText(), /^In \$[\d,]+(\.\d\d)?$/, `${symbol} cost`);
    assert.match(await row.locator(".pf-g b").innerText(), /^[+−]\$[\d,]+(\.\d\d)?$/, `${symbol} gain`);
    assert.match(await row.locator(".pf-g span").innerText(), /^[+−][\d.]+%$/, `${symbol} gain %`);
  }
});

for (const [symbol, type] of [["SUI", SUI_COIN_TYPE], ["USDC", USDC_COIN_TYPE]] as const) {
  test(`desktop: ${symbol} opens its own page beside Swap`, async (t) => {
    const { page, wallet } = await openHome(t, { frame: "desktop", signedIn: true });
    await aggregatorDown(page);
    await openSheet(page);
    const row = holding(page, symbol);
    await row.getByRole("button", { name: `Swap ${symbol}`, exact: true }).waitFor();
    await row.getByRole("link").click();
    await page.waitForURL(url => decodeURIComponent(url.pathname) === `/coin/${type}`);
    assert.equal(wallet.requests().length, 0);
  });

  test(`phone: ${symbol} opens its own page and Back refocuses the balance`, async (t) => {
    const { page, wallet } = await openHome(t, { frame: "phone", signedIn: true });
    await aggregatorDown(page);
    await page.locator("header .mp").tap();
    const row = page.locator("#wl-sheet .wl-bal").filter({ has: page.getByText(symbol, { exact: true }) });
    await row.locator(".wl-val").tap();
    await page.waitForURL(url => decodeURIComponent(url.pathname) === `/coin/${type}`);
    await page.locator("#wl-sheet").waitFor({ state: "hidden" });
    await page.goBack();
    await row.waitFor();
    await assertEventually(() => row.evaluate(el => el === document.activeElement), "cash balance focus");
    assert.equal(wallet.requests().length, 0);
  });
}

test("desktop: tapping a holding opens its coin page", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home.page);
  await openSheet(home.page);
  await holding(home.page, "SNOW").locator("a.pf-c").click({ timeout: 10_000 });
  await home.page.waitForURL((url) => decodeURIComponent(url.pathname).includes(COINS.SNOW!.coinType), { timeout: 15_000 });
});

test("desktop: the total, today's change and a holding move on a stub tick", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const total = totalButton(home.page);
  await total.waitFor({ timeout: 20_000 });
  await openSheet(home.page);
  const value = holding(home.page, "SNOW").locator(".pf-val b");
  await value.waitFor({ timeout: 10_000 });
  const [totalBefore, valueBefore] = [await total.getAttribute("aria-label"), await value.innerText()];
  await stub.tick({ symbol: "SNOW", capPct: 10 });
  await assertEventually(async () => (await total.getAttribute("aria-label")) !== totalBefore, "the total to move");
  await assertEventually(async () => (await value.innerText()) !== valueBefore, "SNOW's value to move");
  assert.match((await total.getAttribute("aria-label")) ?? "", /% over 24 hours/);
});

const sellPreset = (page: Page, pct: number) => page.getByRole("menuitem", { name: new RegExp(pct === 100 ? "^Sell max, all your August" : `^Sell ${pct}% of August`) });

test("desktop: all sell presets fit in a menu without moving the holding or the sheet", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await openSheet(page);
  const row = holding(page, "AUG");
  await row.waitFor();
  const before = await sheet(page).boundingBox();
  const rowBefore = await row.boundingBox();
  await row.getByRole("button", { name: "Sell August" }).click();
  for (const pct of [25, 50, 75, 100]) await sellPreset(page, pct).waitFor();
  assert.deepEqual(await sheet(page).boundingBox(), before);
  assert.deepEqual(await row.boundingBox(), rowBefore);
  await noOtherDialog(page);
  await page.keyboard.press("Escape");
  await sellPreset(page, 25).waitFor({ state: "hidden" });
  assert.equal(await sheet(page).isVisible(), true);
});

test("desktop: Buy and Sell keep the same geometry while a Portfolio trade is pending", async (t) => {
  const { page, wallet } = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  const row = holding(page, "AUG");
  const sell = row.getByRole("button", { name: "Sell August" });
  const buy = row.getByRole("button", { name: /Quick buy .* of August/ });
  const geometry = async () => ({
    row: await row.boundingBox(),
    sell: await sell.boundingBox(),
    buy: await buy.boundingBox(),
  });

  await openSheet(page);
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await buy.waitFor();
    await row.scrollIntoViewIfNeeded();
    const before = await geometry();

    for (const [action, label] of [[sell, "Sell"], [buy, "Buy"]] as const) {
      await action.click();
      if (action === sell) await sellPreset(page, 50).click();
      const request = await wallet.next(15_000);
      const during = await geometry();
      assert.equal(await action.getAttribute("aria-busy"), "true");
      assert.ok(await action.locator(".k-spin").isVisible());
      if (width === 1440 && action === sell) {
        await wallet.approve();
        await expectTradeReceipt(page, /Sold .*AUG/, request);
      } else {
        await wallet.reject();
      }
      await assertEventually(async () => (await action.getAttribute("aria-busy")) !== "true" && await action.isEnabled(),
        "the trade control to be available again");

      assert.deepEqual(during, before, `${width}px, ${label} pending`);
      assert.deepEqual(await geometry(), before, `${width}px, trade ended`);
      assert.ok(before.sell && before.buy);
      assert.equal(before.sell.height, before.buy.height, `${width}px, Buy and Sell heights`);
    }
  }
});

test("desktop: picking 50% requests signing immediately for that coin and amount", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const quotes = await watch(home.page, /\/api\/social\/trades\/quote$/);
  await home.live();
  await openSheet(home.page);
  const row = holding(home.page, "AUG");
  await row.getByRole("button", { name: "Sell August" }).click({ timeout: 10_000 });
  await sellPreset(home.page, 50).click();
  await assertEventually(() => quotes.length > 0, "the sale's quote");
  const body = quotes[0]!.postDataJSON() as { in_coin: string; out_coin: string; amount_in: string; side: string };
  assert.equal(body.side, "sell");
  assert.equal(body.out_coin, SUI_COIN_TYPE);
  assert.equal(body.in_coin, COINS.AUG!.coinType);
  assert.equal(body.amount_in, String(150_000n * 10n ** 9n), "half of the 300,000 AUG held, in atoms");
  const request = await home.wallet.next(15_000);
  await home.wallet.approve();
  await home.page.locator("[data-sonner-toast]").filter({ hasText: /Sold .*AUG/ }).filter({ visible: true }).last().waitFor({ timeout: 15_000 });
  await expectTradeReceipt(home.page, /Sold .*AUG/, request);
  assert.equal(home.wallet.requests().filter((r) => r.kind !== "signPersonalMessage").length, 1, "exactly one signing request");
  assert.equal((await stub.trades()).filter((each) => each.kind === "execute").length, 1);
});

test("desktop: a sale from the drawer lands its toast above the drawer and its scrim at every desktop width", { timeout: 300_000 }, async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.live();
  for (const width of [800, 1024, 1280, 1440]) {
    await home.page.setViewportSize({ width, height: 900 });
    if (!(await sheet(home.page).isVisible())) await openSheet(home.page);
    await holding(home.page, "AUG").getByRole("button", { name: "Sell August" }).click({ timeout: 10_000 });
    await sellPreset(home.page, 25).click();
    const request = await home.wallet.next(15_000);
    await home.wallet.approve();
    await home.page.locator("[data-sonner-toast]").filter({ hasText: /Sold .*AUG/ }).filter({ visible: true }).last().waitFor({ timeout: 15_000 });
    if (process.env.E2E_SHOTS) await home.page.screenshot({ path: `${process.env.E2E_SHOTS}/${width}-6-drawer-sale-toast.png` });
    // The receipt is the trader's result: it keeps its corner over the scrim and the drawer (Jose, 2026-12-24), and its link takes a click.
    const toast = await expectTradeReceipt(home.page, /Sold .*AUG/, request);
    await sheet(home.page).waitFor({ state: "visible" });
    const onTop = await toast.evaluate((card) => {
      const box = card.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return Boolean(hit && card.contains(hit));
    });
    assert.ok(onTop, `at ${width}px the toast paints above the scrim and the drawer`);
    await toast.waitFor({ state: "hidden", timeout: 15_000 }).catch(() => undefined);
  }
});

for (const theme of ["dark", "light"] as const) {
  test(`desktop: paired trade buttons align and keep their color states in ${theme} mode`, async (t) => {
    const { page } = await openHome(t, {
      frame: "desktop", signedIn: true, reducedMotion: true, theme,
      cookies: { "blast.appHome.v2": encodeURIComponent(JSON.stringify({ pay: "sui", amount: "0.01", slippageBps: 300 })) },
    });
    const buyOf = (group: Locator) => group.getByRole("button", { name: /^Quick buy/ });
    const sellOf = (group: Locator) => group.getByRole("button", { name: /^Sell / });
    const face = (action: Locator) => action.evaluate((el) => {
      const css = getComputedStyle(el);
      return { fill: css.background, edge: css.boxShadow };
    });
    async function aligned(group: Locator, height: number) {
      const buy = await buyOf(group).boundingBox();
      const sell = await sellOf(group).boundingBox();
      assert.ok(buy && sell);
      assert.equal(buy.height, height);
      assert.equal(sell.height, height);
      assert.equal(buy.y, sell.y);
    }

    const sell = page.getByRole("button", { name: "Sell Paper Moon", exact: true });
    const moon = sell.locator("..");
    await assertEventually(() => sell.isEnabled(), "the active wallet's holdings", 30_000);
    await aligned(moon, 32);

    const disabledSell = page.getByRole("button", { name: "Sell Pico", exact: true });
    assert.equal(await disabledSell.isDisabled(), true);
    const disabledIdle = await face(disabledSell);
    // A disabled button takes no pointer events, so the row link is on top; move the pointer there anyway.
    await disabledSell.hover({ force: true });
    assert.deepEqual(await face(disabledSell), disabledIdle);

    await page.getByRole("radio", { name: "Grid" }).click();
    const card = page.locator(".gc").filter({ has: sell });
    await card.hover({ position: { x: 12, y: 12 } });
    await aligned(moon, 28);

    const buy = buyOf(moon);
    const buyIdle = await face(buy);
    await buy.hover();
    const buyHover = await face(buy);
    assert.notDeepEqual(buyHover, buyIdle);
    const buyBox = await buy.boundingBox();
    await page.mouse.down();
    assert.notDeepEqual(await face(buy), buyHover);
    assert.deepEqual(await buy.boundingBox(), buyBox);
    await page.mouse.move(0, 0);
    await page.mouse.up();

    await card.hover({ position: { x: 12, y: 12 } });
    const sellIdle = await face(sell);
    await sell.hover();
    const sellHover = await face(sell);
    assert.notDeepEqual(sellHover, sellIdle);
    assert.notDeepEqual(sellHover, buyHover);
    await sell.click();
    await page.getByRole("menu", { name: "Sell Paper Moon" }).waitFor();
    assert.notDeepEqual(await face(sell), sellHover);
    await aligned(moon, 28);
    await page.keyboard.press("Escape");

    // A grid card shows Sell only while the trader holds the coin.
    assert.equal(await page.locator(".gc").getByRole("button", { name: "Sell Pico", exact: true }).count(), 0);

    await page.getByRole("tab", { name: "Trending", exact: true }).click();
    await page.getByRole("radio", { name: "List" }).click();
    const august = page.getByRole("table", { name: /^Trending coins/ }).getByRole("row").filter({
      has: page.getByRole("button", { name: "Sell August", exact: true }),
    });
    await august.hover();
    await aligned(august, 26);

    await openSheet(page);
    await aligned(holding(page, "AUG"), 36);
  });
}

/** A Buy that cannot be pressed again keeps one face through hover and press, alone or beside a Sell. */
async function steadyBuy(page: Page, buy: Locator, what: string) {
  const face = () => buy.evaluate((el) => {
    const css = getComputedStyle(el);
    return { fill: css.background, edge: css.boxShadow, opacity: css.opacity };
  });
  const idle = await face();
  const box = await buy.boundingBox();
  await buy.hover();
  assert.deepEqual(await face(), idle, `${what}: hover leaves the face alone`);
  await page.mouse.down();
  assert.deepEqual(await face(), idle, `${what}: a press leaves the face alone`);
  assert.deepEqual(await buy.boundingBox(), box, `${what}: a press keeps the size`);
  await page.mouse.move(0, 0);
  await page.mouse.up();
}

test("desktop: a busy Buy keeps its face beside Sell, and no preset changes its size", async (t) => {
  const { page, wallet } = await openHome(t, {
    frame: "desktop", signedIn: true, reducedMotion: true,
    cookies: { "blast.appHome.v2": encodeURIComponent(JSON.stringify({ pay: "sui", amount: "0.01", slippageBps: 300 })) },
  });
  const sell = page.getByRole("button", { name: "Sell Paper Moon", exact: true });
  await assertEventually(() => sell.isEnabled(), "the active wallet's holdings", 30_000);
  await page.getByRole("radio", { name: "Grid" }).click();
  // Every tradable coin pairs its ⚡ with a Sell (disabled when not held); the lone ⚡'s rule is pinned in
  // load-bearing-rules.test.ts.
  const card = page.locator(".gc").filter({ has: sell });
  const buy = card.locator(".k-qbuy");
  const setAmount = async (value: string, words: string) => {
    await openQuickBuySettings(page);
    await page.getByRole("textbox", { name: /^Custom buy amount/ }).fill(value);
    await page.keyboard.press("Enter");
    await assertEventually(async () => (await buy.textContent()) === words, "preset on the buy button");
  };
  const size = () => buy.evaluate((button) => { const { width, height } = button.getBoundingClientRect(); return `${width.toFixed(1)}x${height.toFixed(1)}`; });
  await setAmount("99999999", "Buy 99.9M");
  const widest = await size();
  await setAmount("0.01", "Buy with");
  assert.equal(await size(), widest, "no preset changes the button's size");

  // Busy: the wallet holds the signature, so the Buy stays in flight.
  await card.hover({ position: { x: 12, y: 12 } });
  await buy.click();
  await wallet.next(15_000);
  await assertEventually(async () => (await buy.getAttribute("aria-busy")) === "true", "the Buy is in flight");
  await steadyBuy(page, buy, "a busy Buy");
  await wallet.reject();
  await assertEventually(async () => (await buy.getAttribute("aria-busy")) !== "true", "the Buy is free again");
});

for (const side of ["buy", "sell"] as const) {
  test(`desktop: Positions keeps other rows mounted during a ${side} refresh`, async t => {
    const home = await openHome(t, { frame: "desktop", signedIn: true });
    const { page, wallet } = home;
    await waitForDesktopToolbar(page);
    await home.row("PICO").waitFor();
    await page.getByRole("group", { name: "Filter launches" }).getByRole("button", { name: "Positions" }).click();
    await home.row("PICO").waitFor({ state: "hidden" });
    const moon = home.row("MOON");
    await moon.waitFor();
    const sell = page.getByRole("button", { name: "Sell August", exact: true });
    await assertEventually(() => sell.isEnabled(), "the active wallet's holdings");
    if (side === "buy") await home.live();
    const original = await moon.elementHandle();
    const release = Promise.withResolvers<void>();
    let waiting = false;
    await watchSell(page, "Sell Paper Moon");
    await page.route(url => url.pathname === "/api/social/me/portfolio" && url.searchParams.get("view") !== "summary", async route => {
      waiting = true;
      await release.promise;
      await route.fallback();
    });
    try {
      if (side === "buy") await home.quickBuy("AUG");
      else {
        await home.row("AUG").hover();
        await sell.click();
        await sellPreset(page, 25).click();
      }
      const request = await wallet.next(15_000);
      await wallet.approve();
      const receipt = await expectTradeReceipt(page, side === "buy" ? /Bought\s+.?\s*AUG/ : /Sold .*AUG/, request);
      assert.equal(await receipt.locator("xpath=ancestor::*[@data-sonner-toaster]").getAttribute("data-y-position"), "bottom");
      await assertEventually(() => waiting, "the balance is on its way");
      assert.equal(await sell.isEnabled(), true, "Sell stays through the refresh");
      assert.ok(await original?.evaluate(row => row.isConnected), "an unrelated row stays mounted");
      assert.equal(await moon.isVisible(), true);
      assert.equal(await home.row("PICO").count(), 0);
    } finally {
      release.resolve();
    }
    await assertEventually(() => sell.isEnabled(), "Sell is there after the fresh read");
    assert.equal(await sellBlinks(page), 0, "another coin's Sell never blinked");
  });
}

test("desktop: Grid keeps Sell through a refresh and a lagging wallet, and drops it once the position is gone", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page, wallet } = home;
  await waitForDesktopToolbar(page);
  await home.live();
  // One grid that holds both coins: on Launches they sit in two lanes.
  await page.getByRole("tab", { name: "Trending" }).click();
  await page.getByRole("radio", { name: "Grid" }).click();
  const moon = page.getByRole("button", { name: "Sell Paper Moon", exact: true });
  const august = page.getByRole("button", { name: "Sell August", exact: true });
  await assertEventually(() => moon.isEnabled(), "the active wallet's holdings", 30_000);
  await watchSell(page, "Sell Paper Moon");

  let status = "stale";
  let gone = false;
  let reads = 0;
  await page.route((url) => url.pathname === "/api/social/me/portfolio", async (route) => {
    const url = new URL(route.request().url());
    const response = await fetch(new URL(url.pathname + url.search, STUB_URL), { headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` } });
    const data = await response.json();
    data.wallet_sync.status = status;
    if (gone && data.coins) data.coins = data.coins.filter((coin: { coin_type: string }) => coin.coin_type !== COINS.MOON!.coinType);
    reads += 1;
    return route.fulfill({ json: data });
  });
  await page.getByRole("button", { name: /^Quick buy .* of August$/ }).click();
  await wallet.next(15_000);
  await wallet.approve();
  await assertEventually(() => reads > 0, "the read after the buy");
  await page.waitForTimeout(1_000);
  assert.equal(await moon.isEnabled(), true, "a lagging wallet read takes no Sell away");
  assert.equal(await august.isEnabled(), true);
  assert.equal(await sellBlinks(page), 0, "Sell never left the page");

  // The board is still behind. A press sells from the wallet's own balance, and only once that is in.
  const quotes = await watch(page, /\/api\/social\/trades\/quote$/);
  const answer = Promise.withResolvers<void>();
  let refused = true;
  let pressed = 0;
  await page.route((url) => url.pathname === "/api/social/me/wallet" && url.searchParams.has("balance_coin"), async (route) => {
    pressed += 1;
    if (refused) return route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "no" } } });
    await answer.promise;
    const coinType = new URL(route.request().url()).searchParams.get("balance_coin");
    return route.fulfill({ json: { address: VIEWER.address, coin_type: coinType, atoms: "8000000000000", as_of_ms: Date.now() } });
  });
  const sellQuarter = async () => {
    await august.click();
    await sellPreset(page, 25).click();
  };
  await sellQuarter();
  await page.getByText("Could not read your balance in time. Nothing was sold. Try again.").waitFor();
  await assertEventually(() => august.isEnabled(), "Sell is free again after the failed read");
  assert.equal(quotes.length, 0, "nothing is quoted without a balance");

  refused = false;
  pressed = 0;
  await sellQuarter();
  await assertEventually(() => pressed > 0, "the press reads the wallet's balance");
  await page.waitForTimeout(500);
  assert.equal(quotes.length, 0, "nothing is quoted before the balance is in");
  answer.resolve();
  await assertEventually(() => quotes.length > 0, "the sale's quote");
  assert.equal((quotes[0]!.postDataJSON() as { amount_in: string }).amount_in, "2000000000000", "25% of the balance just read, not of the board's");
  await wallet.next(15_000);
  status = "ready";
  gone = true;
  await wallet.approve();
  await page.mouse.move(0, 0);
  await assertEventually(async () => (await moon.count()) === 0, "a finished read without the coin drops its Sell", 15_000);
  await assertEventually(async () => (await page.locator("[data-leaving]").count()) === 0, "its slot closes");
  assert.equal(await august.isEnabled(), true);
});

test("desktop: board Quick Sell uses active holdings and the selected payout", async (t) => {
  const { page, wallet } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    reducedMotion: true,
    cookies: { "blast.appHome.v2": encodeURIComponent(JSON.stringify({ pay: "usdc", amount: "4", slippageBps: 300 })) },
  });
  const held = page.getByRole("button", { name: "Sell Paper Moon", exact: true });
  const unheld = page.getByRole("button", { name: "Sell Pico", exact: true });
  await assertEventually(() => held.isEnabled(), "the active wallet's holdings", 30_000);
  assert.equal(await unheld.isDisabled(), true);
  assert.match((await unheld.getAttribute("aria-description"))!, /^You hold no /);

  await page.getByRole("radio", { name: "Grid" }).click();
  await held.focus();
  await held.press("Enter");
  const cardMenu = page.getByRole("menu", { name: "Sell Paper Moon" });
  await cardMenu.waitFor();
  assert.equal(await cardMenu.getByRole("menuitem").count(), 4);
  await page.keyboard.press("Escape");
  await cardMenu.waitFor({ state: "hidden" });
  assert.equal(await held.evaluate((button) => button === document.activeElement), true);

  await page.getByRole("tab", { name: "Trending", exact: true }).click();
  await page.getByRole("radio", { name: "List" }).click();
  const sell = page.getByRole("table", { name: /^Trending coins/ }).getByRole("button", { name: "Sell August", exact: true });
  await sell.locator('xpath=ancestor::*[@role="row"][1]').hover();
  await sell.click();
  const menu = page.getByRole("menu", { name: "Sell August" });
  await menu.getByText("Max slippage").waitFor();
  assert.equal(await menu.getByText("3%", { exact: true }).count(), 1);
  assert.equal(await menu.getByText("USDC", { exact: true }).count(), 1);
  const quote = page.waitForRequest(/\/api\/social\/trades\/quote$/, { timeout: 15_000 });
  await menu.getByRole("menuitem", { name: /Sell 25% of August.*To USDC/ }).click();
  const body = (await quote).postDataJSON();
  assert.equal(body.side, "sell");
  assert.equal(body.out_coin, USDC_COIN_TYPE);
  assert.equal(body.in_coin, COINS.AUG!.coinType);
  assert.equal(body.amount_in, String(75_000n * 10n ** 9n));
  assert.equal(body.slippage_bps, 300);
  const request = await wallet.next(15_000);
  await wallet.approve();
  await expectTradeReceipt(page, /Sold .*AUG/, request);
});

test("desktop: a 0.01 USDC quick buy and a Portfolio sell use the same currency", async (t) => {
  const { page, wallet } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    cookies: { "blast.appHome.v2": encodeURIComponent(JSON.stringify({ pay: "usdc", amount: "0.01" })) },
  });
  const quotes = await watch(page, /\/api\/social\/trades\/quote$/);
  await openSheet(page);
  const row = holding(page, "AUG");
  await row.getByRole("button", { name: "Quick buy 0.01 USDC of August" }).click();
  await wallet.next(15_000);
  assert.equal(quotes[0]!.postDataJSON().in_coin, USDC_COIN_TYPE);
  assert.equal(quotes[0]!.postDataJSON().amount_in, "10000");
  await wallet.reject();
  await waitForToast(page, /didn.t confirm it/i);

  await row.getByRole("button", { name: "Sell August" }).click();
  await page.getByRole("menuitem", { name: /Sell 25% of August.*To USDC/ }).click();
  const request = await wallet.next(15_000);
  assert.equal(quotes[1]!.postDataJSON().out_coin, USDC_COIN_TYPE);
  await wallet.approve();
  await expectTradeReceipt(page, /Sold .*AUG/, request);
});

test("desktop: USDC stays selected on a SUI curve and a missing route stops both actions", async (t) => {
  const { page, wallet } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    cookies: { "blast.appHome.v2": encodeURIComponent(JSON.stringify({ pay: "usdc", amount: "4" })) },
  });
  const quotes = await watch(page, /\/api\/social\/trades\/quote$/);
  await page.route(/\/api\/social\/trades\/curve-buy$/, route => route.fulfill({
    status: 503,
    json: { error: { code: "service_unavailable", message: "Payout is unavailable." } },
  }));
  await openSheet(page);
  const moon = holding(page, "MOON");
  await moon.getByRole("button", { name: "Quick buy 4 USDC of Paper Moon" }).click();
  await waitForToast(page, /Couldn.t buy/);
  assert.equal(quotes[0]?.postDataJSON().in_coin, USDC_COIN_TYPE);
  assert.equal(quotes[0]?.postDataJSON().out_coin, SUI_COIN_TYPE);
  assert.equal(quotes[0]?.postDataJSON().amount_in, "4000000");

  await moon.getByRole("button", { name: "Sell Paper Moon" }).click();
  const sale = page.waitForRequest(/\/api\/social\/trades\/curve-buy$/, { timeout: 15_000 });
  await page.getByRole("menuitem", { name: /Sell 25% of Paper Moon.*To USDC/ }).click();
  const request = (await sale).postDataJSON();
  assert.equal(request.direction, "sell");
  assert.equal(request.payout, "usdc");
  assert.equal(request.amount, "500000000000000");
  await waitForToast(page, /could not.*|nothing was signed/i);
  assert.equal(wallet.requests().length, 0);

  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "hidden" });
  await openQuickBuySettings(page);
  await page.getByRole("radio", { name: /^SUI, balance/ }).click();
  await page.keyboard.press("Escape");
  await openSheet(page);
  await moon.getByRole("button", { name: /^Quick buy [0-9.]+ SUI of Paper Moon$/ }).waitFor();
  await moon.getByRole("button", { name: "Sell Paper Moon" }).click();
  await page.getByRole("menuitem", { name: /Sell 25% of Paper Moon.*To SUI/ }).waitFor();
});

const OLDIE = coreCoin(listedType("OLDIE"))!;

async function addDust(page: Page) {
  await page.route(/\/api\/social\/me\/portfolio(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("view") === "summary") return route.fallback();
    const response = await fetch(new URL(url.pathname + url.search, STUB_URL), {
      headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` },
    });
    const data = await response.json();
    data.coins.push({
      coin_type: OLDIE.coinType, name: OLDIE.name, symbol: OLDIE.symbol, decimals: OLDIE.decimals,
      icon_url: "https://example.test/outdated.png", presale_id: null, balance: "1",
      basis_usd: "0.00", basis_complete: true, value_usd: "0.00", value_usd_exact: "0.000001", pnl_usd: null, pnl_multiple: null,
    });
    return route.fulfill({ status: response.status, json: data });
  });
}

test("desktop: Portfolio All uses a listed coin's own artwork and keeps positive dust visible", async (t) => {
  const { page } = await openHome(t, {
    frame: "desktop",
    signedIn: true,
    cookies: { "blast.appHome.v2": encodeURIComponent(JSON.stringify({ pay: "usdc", amount: "0.01" })) },
  });
  await addDust(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openSheet(page);
  const row = holding(page, "OLDIE");
  const mark = row.locator("img[data-ready][src$='v1-manifest.jpg']");
  await mark.waitFor();
  assert.equal(await mark.getAttribute("src"), OLDIE.logoUrl);
  assert.equal(await row.locator(".pf-val b").innerText(), "<$0.01");
  assert.equal(await row.locator(".pf-val span").innerText(), "<0.01 OLDIE");
  const buy = row.getByRole("button", { name: `Quick buy 0.01 USDC of ${OLDIE.name}` });
  assert.equal((await buy.innerText()).trim(), "Buy with");
  assert.equal(await buy.locator("img").getAttribute("src"), "/blast-ui/coins/usdc.svg");
  await row.getByRole("button", { name: `Sell ${OLDIE.name}` }).click();
  await page.getByRole("menuitem", { name: /Sell 25% of Oldie.*To USDC/ }).waitFor();
});

test("phone: a coin's dust and its own artwork fit the wallet at 320px", async (t) => {
  const { page } = await openHome(t, { frame: "phone", signedIn: true });
  await addDust(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.locator("header .mp").click();
  const row = page.locator(".wl-bal").filter({ hasText: "OLDIE" });
  await row.locator("img[data-ready][src$='v1-manifest.jpg']").waitFor();
  await row.scrollIntoViewIfNeeded();
  assert.match(await row.innerText(), /<0.01/);
  assert.ok(await row.evaluate(node => node.scrollWidth <= node.clientWidth));
  const bounds = await row.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y + bounds.height <= 844);
});

test("desktop: a curve sale shows the coin and opens the signed transaction", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.live();
  await openSheet(home.page);
  await holding(home.page, "MOON").getByRole("button", { name: "Sell Paper Moon" }).click();
  await home.page.getByRole("menuitem", { name: /^Sell 25% of Paper Moon/ }).click();
  const request = await home.wallet.next(15_000);
  await home.wallet.approve();
  const toast = await expectTradeReceipt(home.page, /Sold .*MOON/, request);
  const view = toast.getByRole("link", { name: "View transaction" });
  const href = await view.getAttribute("href");
  assert.ok(href);
  await home.context.route(href, (route) => route.fulfill({ contentType: "text/html", body: "<title>Explorer fixture</title>" }));
  const [explorer] = await Promise.all([home.page.waitForEvent("popup"), view.click()]);
  await explorer.waitForURL(href);
  await explorer.close();
});

test("desktop: 50% twice sells half of what is left, and a refused sale between keeps that cut", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const quotes = await watch(home.page, /\/api\/social\/trades\/quote$/);
  await openSheet(home.page);
  const row = holding(home.page, "AUG");
  const sell = row.getByRole("button", { name: "Sell August" });
  /** One 50% sale: the amount its first quote asked for. */
  const sellHalf = async (approve: boolean) => {
    const start = quotes.length;
    await sell.click({ timeout: 10_000 });
    await sellPreset(home.page, 50).click();
    await assertEventually(() => quotes.length > start, "the sale's quote");
    const asked = (quotes[start]!.postDataJSON() as { amount_in: string }).amount_in;
    await home.wallet.next(15_000);
    if (approve) {
      await home.wallet.approve();
      await assertEventually(() => sell.isEnabled(), "the landed sale releases Sell", 15_000);
    } else {
      await home.wallet.reject();
      await assertEventually(() => sell.isEnabled(), "Sell is back after the refusal");
    }
    return asked;
  };
  const atoms = (aug: bigint) => String(aug * 10n ** 9n);
  // 300,000 AUG held: half, then half of the 150,000 left whether or not the read has moved, and a refusal in
  // between must not forget the first sale.
  assert.equal(await sellHalf(true), atoms(150_000n));
  assert.equal(await sellHalf(false), atoms(75_000n));
  assert.equal(await sellHalf(true), atoms(75_000n));
});

test("desktop: a refused signature shows the error toast and keeps the row", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await openSheet(home.page);
  const row = holding(home.page, "AUG");
  await row.getByRole("button", { name: "Sell August" }).click({ timeout: 10_000 });
  await sellPreset(home.page, 25).click();
  await home.wallet.next(15_000);
  await home.wallet.reject();
  // It is a sonner custom toast (no data-type): its error tone is the alert glyph.
  await waitForToast(home.page, /didn.t confirm it/i);
  assert.equal((await stub.trades()).filter((each) => each.kind === "execute").length, 0);
  await row.waitFor();
  await row.getByRole("button", { name: "Sell August" }).click();
  await sellPreset(home.page, 25).click();
  await home.wallet.next(15_000);
  await home.wallet.reject();
  assert.equal((await stub.trades()).filter((each) => each.kind === "execute").length, 0);
});

test("desktop: a holding's bolt is the one-tap quick buy, with no dialog", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const quotes = await watch(home.page, /\/api\/social\/trades\/quote$/);
  await openSheet(home.page);
  await holding(home.page, "AUG").getByRole("button", { name: /^Quick buy .+ of August$/ }).click({ timeout: 10_000 });
  await assertEventually(() => quotes.length > 0, "the quick buy's quote");
  const body = quotes[0]!.postDataJSON() as { out_coin: string; side: string };
  assert.equal(body.side, "buy");
  assert.equal(body.out_coin, COINS.AUG!.coinType);
  await noOtherDialog(home.page);
  const request = await home.wallet.next(15_000);
  assert.equal(home.wallet.requests().filter((r) => r.kind !== "signPersonalMessage").length, 1, "exactly one signing request");
  await home.wallet.approve();
  const receipt = await expectTradeReceipt(home.page, /Bought\s+.?\s*AUG/, request);
  assert.equal(await receipt.locator("xpath=ancestor::*[@data-sonner-toaster]").getAttribute("data-y-position"), "bottom");
});

test("phone: the wallet sheet shows balances and 24-hour performance without a profile link", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await aggregatorDown(home.page);
  await home.page.setViewportSize({ width: 320, height: 844 });
  await home.page.locator("header[data-shell-topbar] .mp-d").waitFor();
  assert.equal(await home.page.locator("header [data-header-wallet]:visible").count(), 0);
  await home.page.locator("button[data-header-profile]:enabled").click();
  const picker = home.page.getByRole("menu", { name: "Profile menu", exact: true });
  const wallets = picker.getByRole("menuitem", { name: /^(Your|Switch) wallet/ });
  // The row names the wallet in use, not the account above it.
  await wallets.getByText(shortAddress(VIEWER.address), { exact: true }).waitFor();
  await wallets.click();
  const bounds = await picker.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320, "the picker fits the phone");
  // Each wallet row has its own copy item, named for the wallet; the active wallet's row comes first.
  await picker.getByRole("menuitem", { name: /^Copy .+ address$/ }).first().click();
  await picker.getByRole("menuitem", { name: "Copied", exact: true }).waitFor();
  assert.equal(await home.readClipboard(), VIEWER.address);
  await home.page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
  const pill = home.page.locator("header .mp");
  await pill.locator(".mp-d").waitFor();
  assert.ok(await pill.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const fits = (part: Element) => {
      const bounds = part.getBoundingClientRect();
      return bounds.left >= box.left && bounds.right <= box.right && bounds.top >= box.top
        && bounds.bottom <= box.bottom && part.scrollWidth <= Math.ceil(bounds.width);
    };
    const move = button.querySelector(".mp-d")!;
    const value = button.querySelector(".mp-v")!;
    const a = value.getBoundingClientRect();
    const b = move.getBoundingClientRect();
    return fits(value) && fits(move) && a.top < b.bottom && b.top < a.bottom;
  }), "the portfolio value and 24h change both fit the button");
  await pill.click();
  const wallet = home.page.locator("#wl-sheet");
  await wallet.locator(".wl-tot").waitFor();
  // The turning digits are a picture in a shadow root; the total is the text a screen reader gets.
  assert.match(await wallet.locator(".wl-v").evaluate((total) => total.textContent!), /^\$[\d,]+\.\d\d$/);
  assert.deepEqual((await wallet.locator(".wl-sym").allInnerTexts()).slice(0, 2), ["SUI", "USDC"]);
  assert.match(await wallet.locator(".wl-tot").innerText(), /% 24h/);
  assert.equal(await wallet.getByRole("link", { name: "Portfolio", exact: true }).count(), 0);
});

test("phone: a holding opens its own coin and Back restores the wallet at that row", async (t) => {
  const { page, wallet } = await openHome(t, { frame: "phone", signedIn: true });
  await aggregatorDown(page);
  await page.setViewportSize({ width: 404, height: 617 });
  const sheet = page.locator("#wl-sheet");
  const list = sheet.locator(".wl-bals");
  const snow = sheet.locator(".wl-bal").filter({ hasText: "SNOW" });
  await page.locator("header .mp").click();
  await snow.waitFor();
  assert.equal(await snow.getAttribute("href"), `/coin/${encodeURIComponent(COINS.SNOW!.coinType)}`);
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  // Playwright may scroll the row past the vesting notice before touching it.
  // Back should return to the position the trader saw at the instant of the tap.
  const [top] = await Promise.all([
    list.evaluate(el => new Promise<number>(resolve => {
      el.addEventListener("pointerdown", () => resolve(el.scrollTop), { once: true });
    })),
    snow.locator(".wl-val").tap(),
  ]);
  assert.ok(top > 0);
  for (const via of ["tap", "forward", "keyboard"]) {
    if (via === "forward") await page.goForward();
    if (via === "keyboard") await snow.press("Enter");
    await page.waitForURL(url => decodeURIComponent(url.pathname) === `/coin/${COINS.SNOW!.coinType}`);
    await sheet.waitFor({ state: "hidden" });
    const dock = page.locator("[data-coin-trade-dock]");
    await dock.getByRole("button", { name: "Buy", exact: true }).waitFor();
    await dock.getByRole("button", { name: "Sell", exact: true }).waitFor();
    if (via === "keyboard") {
      const entry = await page.evaluate(() => window.history.length);
      // A phone's coin page has no top bar: its wallet opens from the profile menu, in the bottom bar.
      await page.getByRole("button", { name: /^Your profile/ }).tap();
      await page.getByRole("menuitem", { name: /^Portfolio/ }).tap();
      await snow.tap();
      await sheet.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => window.history.length), entry, "already on this coin");
      await page.getByRole("link", { name: "Back to Wallet", exact: true }).click();
    } else await page.goBack();
    await snow.waitFor();
    await assertEventually(() => snow.evaluate(el => el === document.activeElement), "holding focus");
    assert.ok(Math.abs((await list.evaluate(el => el.scrollTop)) - top) <= 1);
  }
  assert.equal(wallet.requests().length, 0);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.goForward();
  await page.goBack();
  await page.locator("header .mp").waitFor();
  assert.equal(await sheet.isVisible(), false, "closing the wallet clears the return");
});

test("phone: the wallet total moves on a stub tick", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.page.locator("header .mp").click({ timeout: 20_000 });
  const value = home.page.locator("#wl-sheet .wl-v");
  await value.waitFor();
  await home.page.locator("#wl-sheet .wl-sym").filter({ hasText: /^MOON$/ }).waitFor();
  await home.live();
  const before = await value.innerText();
  // MOON is held and on the open New lane, whose live row lends the wallet its price.
  await stub.tick({ symbol: "MOON", capPct: 10 });
  await assertEventually(async () => (await value.innerText()) !== before, "the wallet total to move");
});

test("phone: signed out, no wallet money", async (t) => {
  const home = await openHome(t, { frame: "phone" });
  await home.row("MOON").waitFor();
  assert.equal(await home.page.locator("#wl-sheet .wl-tot").count(), 0);
});

test("desktop: a second click at either portfolio button closes the drawer", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const available = page.locator("[data-shell-dock]").getByRole("button", { name: /^Open portfolio/ });
  await page.setViewportSize({ width: 844, height: 320 });
  for (const trigger of [totalButton(page), available]) {
    await trigger.waitFor();
    const box = await trigger.boundingBox();
    assert.ok(box);
    await trigger.click();
    await sheet(page).waitFor();
    await sheet(page).evaluate(async (panel) => {
      await Promise.allSettled(panel.getAnimations().map((animation) => animation.finished));
    });
    // A landscape window must still allow reaching and interacting with the last rows.
    await holding(page, "AUG").getByRole("button", { name: "Sell August" }).click({ trial: true });
    // A modal intercepts pointer input. Repeat the physical click where the user opened it.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sheet(page).waitFor({ state: "hidden", timeout: 3000 });
  }
});

test("desktop: the dock keeps its placeholders until the wallet finishes syncing", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  const summary = /\/api\/social\/me\/portfolio(?:\?|$)/;
  await page.route(summary, async (route) => {
    const url = new URL(route.request().url());
    const response = await fetch(new URL(url.pathname + url.search, STUB_URL), {
      headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` },
    });
    const data = await response.json();
    data.wallet_sync.status = "syncing";
    return route.fulfill({ json: data });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('[data-header-balance="unavailable"]').waitFor();
  const dock = page.locator("[data-shell-dock]");
  const loading = dock.getByRole("status", { name: "Loading available balances" });
  await loading.waitFor();
  await page.unroute(summary);
  await dock.getByRole("button", { name: /^Open portfolio Available/ }).waitFor({ timeout: 20_000 });
  assert.equal(await loading.count(), 0);
});
