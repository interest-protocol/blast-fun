/**
 * The phone tab bar, and the desktop rail, a cash row's Swap and key S, open the same Home Swap dialog.
 * The desktop tests trade a graduated coin (AUG) through the loopback stub.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Locator, Page } from "playwright-core";

import { aggregatorDown, CURVE_COIN, eventually, expectTradeReceipt, leastOut, openHome, passDoubleTap, readLeastOut, typeSlippage, waitForPress, type Home } from "../lib/home.ts";
import { STUB_URL, stub } from "../lib/stub.ts";
import { COINS, launchIdOf, POOL_COIN } from "../stub/board.ts";

const swapTab = (page: import("playwright-core").Page) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Swap" });

test("phone: the tab bar's Swap opens the swap sheet on V2 Home", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.row("MOON").waitFor();
  await home.expectNoDialog();

  await waitForPress(home.page);
  await swapTab(home.page).click();
  const sheet = home.page.getByRole("dialog").filter({ visible: true }).first();
  await sheet.waitFor({ timeout: 15_000 });
  assert.match(await sheet.innerText(), /SUI/, "the sheet opens on the plain SUI swap");
});

const SUI = "0x2::sui::SUI";
const rail = (page: Page) => page.getByRole("navigation", { name: "Primary" });
const swapDialog = (page: Page) => page.getByRole("dialog").filter({ visible: true }).first();
const sameType = (a: string, b: string) => a.replace(/^0x0*/, "") === b.replace(/^0x0*/, "");

/** Opens Swap from the rail and picks `symbol` on the receive side by searching for it. */
async function swapFor(home: Home, symbol: string, beforeReceive?: (dialog: ReturnType<typeof swapDialog>) => Promise<void>): Promise<Page> {
  const { page } = home;
  await home.row(symbol).waitFor();
  await waitForPress(page);
  const desktopSwap = rail(page).getByRole("button", { name: /^Swap/ });
  await (await desktopSwap.isVisible() ? desktopSwap : swapTab(page)).click();
  const dialog = swapDialog(page);
  await dialog.getByRole("heading", { name: "Swap" }).waitFor({ timeout: 15_000 });
  await beforeReceive?.(dialog);
  // The trade part of the window is its own download.
  await dialog.getByRole("button", { name: /^Select coin/ }).click({ timeout: 30_000 });
  await dialog.getByRole("heading", { name: "Select coin" }).waitFor();
  await dialog.getByRole("textbox", { name: "Search coins" }).fill(symbol);
  await dialog.getByRole("region", { name: "Results" }).getByRole("button", { name: new RegExp(`^${symbol}, `) }).click();
  await dialog.getByRole("heading", { name: `Buy ${symbol}` }).waitFor();
  return page;
}

const quotedOut = async (home: Home, symbol: string) => Number(await readLeastOut(swapDialog(home.page), symbol));

test("desktop: Swap opens from the rail, a cash row in the portfolio and key S", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await aggregatorDown(home.page);
  await home.row("AUG").waitFor();
  await waitForPress(page);
  const heading = () => swapDialog(page).getByRole("heading", { name: "Swap" });

  // The dialog animates out after Escape: wait for it to leave before checking nothing else is open.
  const closed = async () => {
    await page.keyboard.press("Escape");
    // By CSS: the role query skips the closing dialog (aria-hidden) while it is still drawn.
    await page.locator("[role=dialog]").filter({ visible: true }).first().waitFor({ state: "hidden" });
    await home.expectNoDialog();
  };
  await rail(page).getByRole("button", { name: "Swap" }).click();
  await heading().waitFor({ timeout: 15_000 });
  await closed();

  // The drawer's SUI row starts a swap from SUI.
  await page.locator('[data-header-balance="ready"]').click();
  const portfolio = page.getByRole("dialog", { name: "Portfolio" });
  await portfolio.getByRole("button", { name: "Swap SUI", exact: true }).click();
  // The drawer steps aside, so the swap is the only panel open.
  await portfolio.waitFor({ state: "hidden" });
  await swapDialog(page).getByRole("button", { name: /^Pay with SUI/ }).waitFor({ timeout: 15_000 });
  await closed();

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("s");
  await heading().waitFor();
  assert.deepEqual(home.wallet.requests(), [], "opening sends nothing");
});

test("desktop: each side can browse and search for coins", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home.page);
  const page = await swapFor(home, "AUG");
  const dialog = swapDialog(page);

  // The pay side: the held coins and the screen's trending coins; AUG, just picked, is Recent.
  await dialog.getByRole("button", { name: "Pay with SUI. Change coin" }).click();
  await dialog.getByRole("heading", { name: "Pay with" }).waitFor();
  const scopes = dialog.getByRole("radiogroup", { name: "Browse coins" });
  assert.deepEqual(await scopes.getByRole("radio").allTextContents(), ["All", "Trending", "New", "Graduated"]);
  await dialog.getByRole("region", { name: "Recent" }).getByRole("button", { name: /^AUG, / }).waitFor();
  await dialog.getByRole("region", { name: "Yours" }).getByRole("button", { name: /^SUI, Sui, you hold / }).waitFor();
  await dialog.getByRole("region", { name: "Ecosystem" }).getByRole("button", { name: /^BROOK, Brook/ }).waitFor();
  await dialog.getByRole("region", { name: "Memes" }).getByRole("button").first().waitFor();
  const pickerHeight = (await dialog.boundingBox())?.height;
  await scopes.getByRole("radio", { name: "Trending", exact: true }).click();
  await dialog.getByRole("region", { name: "Trending" }).getByRole("button").first().waitFor();
  assert.equal(await dialog.getByRole("region", { name: "Yours" }).count(), 0);

  // Search finds a coin by ticker; a word with no coin says so.
  await dialog.getByRole("textbox", { name: "Search coins" }).fill("zzzz");
  await dialog.getByText("Try a ticker or a name").waitFor();
  assert.equal((await dialog.boundingBox())?.height, pickerHeight, "no matches use the same height as a full picker");
  await dialog.getByRole("textbox", { name: "Search coins" }).fill("USDC");
  await dialog.getByRole("region", { name: "Results" }).waitFor();
  assert.equal((await dialog.boundingBox())?.height, pickerHeight, "one match uses the same height as a full picker");
  await dialog.getByRole("region", { name: "Results" }).getByRole("button", { name: /^USDC, / }).click();
  await dialog.getByRole("button", { name: "Pay with USDC. Change coin" }).waitFor();
  await dialog.getByRole("button", { name: /^Receive AUG\. Change coin/ }).waitFor();
});

/** The server's answer when it has no price for a pair. */
const unpriced = (asked: Readonly<Record<string, unknown>>, reason: "no_pool" | "pool_unavailable") => ({
  balance_failure: null, quote_id: null, expires_at_ms: null, quoted_at_ms: Date.now(),
  ...asked, amount_in: null, amount_out: null, min_out: null,
  price_impact_bps: null, price_impact_unavailable: null, fee_bps: null, fee_amount: null,
  blast_fee_bps: null, blast_fee_amount: null, route: [], route_label: null, price_per_out: null,
  amount_in_usd: null, amount_out_usd: null, network_fee: null, dry_run: "not_run",
  offer_refused: null, unavailable_reason: reason,
});

for (const scenario of ["no_pool", "quote request failure", "no_pool with a cached launch"] as const) {
  test(`desktop: Retry discovers a picker coin's curve after ${scenario}`, async (t) => {
    const home = await openHome(t, { frame: "desktop", signedIn: true });
    const coin = (await stub.state()).coins.find(({ symbol }) => symbol === CURVE_COIN)!;
    await aggregatorDown(home.page);
    const summaryDown = scenario === "no_pool with a cached launch";
    if (summaryDown) {
      const first = swapDialog(await swapFor(home, CURVE_COIN));
      await leastOut(first, CURVE_COIN).waitFor({ timeout: 15_000 });
      await home.page.keyboard.press("Escape");
      await home.page.locator("[role=dialog]").filter({ visible: true }).first().waitFor({ state: "hidden" });
      // Reopen after the shared market read has aged out.
      await home.page.clock.setFixedTime(new Date(Date.now() + 11_000));
    }
    let failedQuotes = 0;
    await home.page.route("**/api/social/trades/quote", (route) => {
      failedQuotes++;
      if (scenario === "quote request failure") {
        return route.fulfill({ status: 422, json: { error: { code: "pool_unavailable", message: "No route available." } } });
      }
      const { side, in_coin, out_coin, slippage_bps } = route.request().postDataJSON();
      return route.fulfill({ json: unpriced({ side, in_coin, out_coin, slippage_bps }, "no_pool") });
    });
    let showCurve = false;
    let resolved = 0;
    await home.page.route((url) => url.pathname.includes("/market/coins/")
      && sameType(decodeURIComponent(url.pathname.split("/").at(-1)!), coin.coinType), async (route) => {
      resolved++;
      if (summaryDown) return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "Market summary unavailable." } } });
      if (showCurve) return route.fallback();
      const url = new URL(`/internal/public-read/api/v1/market/coins/${encodeURIComponent(coin.coinType)}`, STUB_URL);
      const response = await fetch(url);
      assert.ok(response.ok, "the loopback market fixture answered");
      const summary = await response.json();
      const pool = summary.current_pool.replace(/^blast_curve:/, "cetus:");
      return route.fulfill({ json: { ...summary, current_pool: pool, pools: [pool] } });
    });

    const dialog = swapDialog(await swapFor(home, CURVE_COIN));
    const retry = dialog.getByRole("button", { name: "Retry", exact: true });
    await retry.waitFor({ timeout: 15_000 });
    assert.ok(resolved > 0, "the picker used the dedicated route read before quoting");
    assert.ok(failedQuotes > 0, "Retry appeared after the aggregator reported no usable quote");
    if (scenario !== "quote request failure") {
      await dialog.getByText("Code: no_pool.", { exact: true }).waitFor({ state: "attached" });
    }
    const readsBeforeRetry = resolved;
    showCurve = true;
    const curveObject = /\/sui\.rpc\.v2\.LedgerService\/BatchGetObjects$/;
    if (summaryDown) {
      // The cached route also stays recoverable when its first on-chain read fails.
      await home.page.route(curveObject, (route) => route.abort("failed"));
    }
    await retry.click();
    if (summaryDown) {
      await dialog.getByText(/launch could not be read from Sui/i).waitFor({ timeout: 18_000 });
      await home.page.unroute(curveObject);
      await retry.click();
    }
    await leastOut(dialog, CURVE_COIN).waitFor({ timeout: 18_000 });
    await dialog.getByRole("button", { name: new RegExp(`^Buy ${CURVE_COIN}`) }).waitFor();
    assert.ok(resolved > readsBeforeRetry, "Retry refreshed the route for the same selected coin");
    assert.deepEqual(home.wallet.requests(), [], "refreshing the route asks nothing of the wallet");
  });
}

for (const initial of ["an unreadable launch", "another coin's migrated launch"] as const) {
  test(`desktop: Retry refreshes a summary that pointed to ${initial}`, async (t) => {
    const home = await openHome(t, { frame: "desktop", signedIn: true });
    const coin = (await stub.state()).coins.find(({ symbol }) => symbol === CURVE_COIN)!;
    let lookups = 0;
    await home.page.route((url) => url.pathname.includes("/market/coins/")
      && sameType(decodeURIComponent(url.pathname.split("/").at(-1)!), coin.coinType), async (route) => {
      lookups++;
      if (lookups > 1) return route.fallback();
      const url = new URL(`/internal/public-read/api/v1/market/coins/${encodeURIComponent(coin.coinType)}`, STUB_URL);
      const response = await fetch(url);
      assert.ok(response.ok, "the loopback market fixture answered");
      const summary = await response.json();
      const launchId = initial === "an unreadable launch" ? `0x${"f".repeat(64)}` : launchIdOf(COINS.AUG!.n);
      const oldPool = `blast_curve:${launchId}`;
      return route.fulfill({ json: { ...summary, current_pool: oldPool, pools: [oldPool] } });
    });

    const dialog = swapDialog(await swapFor(home, CURVE_COIN));
    const code = initial === "an unreadable launch" ? "service_unavailable" : "trade_coin_mismatch";
    await dialog.getByText(`Code: ${code}.`, { exact: true }).waitFor({ state: "attached", timeout: 15_000 });
    await dialog.getByRole("button", { name: /^Receive MOON\. Change coin/ }).waitFor();
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    await leastOut(dialog, CURVE_COIN).waitFor({ timeout: 15_000 });
    assert.equal(lookups, 2, "Retry resolved a fresh launch for the same coin");
    assert.deepEqual(home.wallet.requests(), [], "refreshing the route asks nothing of the wallet");
  });
}

test("desktop: a missing curve summary leaves the chosen sell coin and amount on the aggregator", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const coin = (await stub.state()).coins.find(({ symbol }) => symbol === CURVE_COIN)!;
  await aggregatorDown(home.page);
  let failedReads = 0;
  await home.page.route((url) => url.pathname.includes("/market/coins/")
    && sameType(decodeURIComponent(url.pathname.split("/").at(-1)!), coin.coinType), (route) => {
    failedReads++;
    return route.fulfill({ status: 503, json: { error: { code: "service_unavailable", message: "Market summary unavailable." } } });
  });

  const page = await swapFor(home, CURVE_COIN, async (dialog) => {
    await dialog.getByRole("button", { name: "Pay with SUI. Change coin" }).click({ timeout: 30_000 });
    await dialog.getByRole("textbox", { name: "Search coins" }).fill("USDC");
    await dialog.getByRole("region", { name: "Results" }).getByRole("button", { name: /^USDC, / }).click();
    await dialog.getByRole("textbox", { name: "You pay", exact: true }).fill("7");
  });
  const dialog = swapDialog(page);
  await dialog.getByRole("button", { name: "Pay with USDC. Change coin" }).waitFor({ timeout: 5_000 });
  assert.equal(await dialog.getByRole("textbox", { name: "You pay", exact: true }).inputValue(), "7");
  assert.ok(await quotedOut(home, CURVE_COIN) > 0);
  await dialog.getByRole("button", { name: "Pay with USDC. Change coin" }).click();
  const baseCoins = dialog.getByRole("group", { name: "Base coins" });
  await baseCoins.getByRole("button", { name: "SUI", exact: true }).click();
  await dialog.getByRole("button", { name: "Pay with SUI. Change coin" }).click();
  await baseCoins.getByRole("button", { name: "USDC", exact: true }).click();
  await dialog.getByRole("button", { name: "Pay with USDC. Change coin" }).waitFor();
  await dialog.getByRole("textbox", { name: "You pay", exact: true }).fill("7");
  assert.ok(await quotedOut(home, CURVE_COIN) > 0);
  assert.ok(failedReads > 0, "the aggregator could quote despite the failed summary");
  assert.deepEqual(home.wallet.requests(), [], "quoting asks nothing of the wallet");
});

test("desktop: flip swaps the coins; the quote follows the amount", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home.page);
  const page = await swapFor(home, "AUG");
  const dialog = swapDialog(page);
  const ten = await quotedOut(home, "AUG");
  assert.ok(ten > 0, "10 SUI buys some AUG");

  await dialog.getByRole("textbox", { name: "You pay", exact: true }).fill("20");
  await eventually(async () => await quotedOut(home, "AUG") !== ten, "the quote follows the amount");
  const twenty = await quotedOut(home, "AUG");
  assert.ok(Math.abs(twenty / ten - 2) < 0.05, `20 SUI buys about twice 10 SUI (${twenty} vs ${ten})`);

  await dialog.getByRole("button", { name: "Swap sell and receive coins" }).click();
  await dialog.getByRole("heading", { name: "Sell AUG" }).waitFor();
  await dialog.getByRole("button", { name: "Pay with AUG. Change coin" }).waitFor();
  await dialog.getByRole("button", { name: /^Receive SUI\. Change coin/ }).waitFor();
});

test("desktop: the signing request carries the right coins and amount; success and reject", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home.page);
  const aug = (await stub.state()).coins.find((coin) => coin.symbol === POOL_COIN)!;
  const created: { amount_in: string; quote_id: string }[] = [];
  const quoted = new Map<string, { in_coin: string; out_coin: string; amount_in: string | null }>();
  home.page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "POST") return;
    if (path === "/api/social/trades") created.push(request.postDataJSON());
    if (path === "/api/social/trades/quote") quoted.set(String(quoted.size), request.postDataJSON());
  });
  const page = await swapFor(home, "AUG");
  const dialog = swapDialog(page);
  const buy = dialog.getByRole("button", { name: /^Buy AUG$/ });
  await quotedOut(home, "AUG");

  // The press immediately requests the sealed quote and holds the selected pair.
  const resumeQuote = Promise.withResolvers<void>();
  await page.route("**/api/social/trades/quote", async (route) => {
    await resumeQuote.promise;
    await route.fallback();
  }, { times: 1 });
  try {
    await buy.click();
    await dialog.getByRole("button", { name: "Buying…", exact: true }).waitFor({ timeout: 2_000 });
    assert.equal(await dialog.getByRole("button", { name: /Undo|Confirm/ }).count(), 0);
    assert.equal(await dialog.getByRole("button", { name: "Receive AUG. Change coin" }).getAttribute("aria-disabled"), "true");
    assert.equal(home.wallet.requests().length, 0, "the wallet waits for the sealed quote");
  } finally {
    resumeQuote.resolve();
  }

  // Reject: nothing is bought and the button comes back.
  const declined = await home.wallet.next(15_000);
  assert.equal(declined.kind, "signTransaction");
  await home.wallet.reject();
  await buy.waitFor({ timeout: 15_000 });
  assert.equal(await dialog.getByRole("button", { name: /Bought/ }).count(), 0);

  // Approve: one more signing request, for 10 SUI of AUG, and the dialog says Bought. The refusal line stands
  // where the money line was until the next press.
  await buy.click();
  const request = await home.wallet.next(15_000);
  assert.equal(request.kind, "signTransaction");
  await home.wallet.approve();
  await dialog.getByRole("button", { name: /Bought/ }).waitFor({ timeout: 15_000 });
  await expectTradeReceipt(page, /Bought .*AUG/, request);
  assert.equal(await dialog.getByRole("textbox", { name: "You pay", exact: true }).inputValue(), "");
  assert.equal(await dialog.locator(".sw-get output").innerText(), "0");
  await dialog.getByRole("button", { name: "Pay with SUI. Change coin" }).waitFor();
  await dialog.getByRole("button", { name: "Receive AUG. Change coin" }).waitFor();
  assert.equal(home.wallet.requests().length, 2, "one signing request per press");

  const asked = [...quoted.values()].filter((each) => each.amount_in === "10000000000");
  assert.ok(asked.length > 0, "the quote asks for 10 SUI");
  for (const each of asked) {
    assert.ok(sameType(each.in_coin, SUI), "pays SUI");
    assert.ok(sameType(each.out_coin, aug.coinType), "gets AUG");
  }
  assert.ok(created.length >= 1 && created.every((each) => each.amount_in === "10000000000"), "the trade is for 10 SUI");
  const kinds = (await stub.trades()).filter((each) => each.symbol === POOL_COIN).map((each) => each.kind);
  assert.ok(kinds.includes("create"), `the trade was built (${kinds.join(", ")})`);
});

test("phone: messages and a confirmed curve swap keep the form in place", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  const page = await swapFor(home, CURVE_COIN);
  const dialog = swapDialog(page);
  const amount = dialog.getByRole("textbox", { name: "You pay", exact: true });
  const action = dialog.locator("[data-trade]");
  const isFocused = (field: Locator) => field.evaluate((element) => element === document.activeElement);
  const geometry = () => dialog.evaluate((popup) => {
    const button = popup.querySelector("[data-trade]")!.getBoundingClientRect();
    const modal = popup.getBoundingClientRect();
    return { height: modal.height, offset: button.top - modal.top, button: button.height };
  });

  await leastOut(dialog, CURVE_COIN).waitFor({ timeout: 15_000 });
  const slippage = await typeSlippage(dialog, "2");
  const ready = await geometry();
  await slippage.fill("99999999");
  await dialog.getByRole("button", { name: /^Set slippage to / }).waitFor();
  await amount.focus();
  await action.click();
  assert.equal(await isFocused(slippage), true, "a press goes to the slippage field");
  assert.deepEqual(await geometry(), ready, "invalid slippage leaves the action in place");

  await slippage.fill("2");
  // More than the wallet's 140.1 SUI, and less than fills the curve: that adds its own lines.
  await amount.fill("150");
  await passDoubleTap(page);
  await dialog.getByRole("button", { name: "Not enough SUI", exact: true }).click();
  assert.equal(await isFocused(amount), true, "a press goes to the amount");
  assert.deepEqual(await geometry(), ready, "insufficient balance leaves the action in place");
  assert.equal(home.wallet.requests().length, 0, "a reason never asks the wallet");
  await amount.fill("10");
  await leastOut(dialog, CURVE_COIN).waitFor();
  await passDoubleTap(page);
  await action.click();
  await dialog.getByRole("button", { name: "Buying…", exact: true }).waitFor();
  assert.deepEqual(await geometry(), ready, "signing leaves the action in place");
  const request = await home.wallet.next(15_000);
  await home.wallet.approve();
  const bought = dialog.getByRole("button", { name: "Bought", exact: true });
  // The confirmation is transient. Read its box in the same lookup that finds it.
  const check = await bought.locator(".k-ok").evaluate((icon) => {
    const { width, height } = icon.getBoundingClientRect();
    return [width, height];
  }, undefined, { timeout: 15_000 });
  assert.deepEqual(check, [18, 18], "success check matches the button icon size");
  assert.deepEqual(await geometry(), ready, "confirmation leaves the action in place");
  assert.equal(await amount.inputValue(), "");
  assert.equal(await dialog.locator(".sw-get output").innerText(), "0");
  await expectTradeReceipt(page, /Bought .*MOON/, request);
  await dialog.getByRole("button", { name: "Enter an amount", exact: true }).waitFor({ timeout: 10_000 });
  await dialog.getByRole("button", { name: "Pay with SUI. Change coin" }).waitFor();
  await dialog.getByRole("button", { name: "Receive MOON. Change coin" }).waitFor();

  // A new amount can be traded from the retained pair without reopening.
  await amount.fill("1");
  await dialog.getByRole("button", { name: "Buy MOON", exact: true }).click();
  await home.wallet.next(15_000);
  await home.wallet.reject();
  assert.equal(home.wallet.requests().length, 2, "one wallet request per press");
});

test("desktop: a curve Swap receipt arrives after closing and reopening the dialog", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await aggregatorDown(home.page);
  const page = await swapFor(home, CURVE_COIN);
  const dialog = swapDialog(page);
  await leastOut(dialog, CURVE_COIN).waitFor({ timeout: 15_000 });

  const resume = Promise.withResolvers<void>();
  await page.route("**/api/presale/sponsor/*/execute", async (route) => {
    await resume.promise;
    await route.fallback();
  });
  const buy = dialog.getByRole("button", { name: `Buy ${CURVE_COIN}`, exact: true });
  await buy.click();
  const request = await home.wallet.next(15_000);
  try {
    await Promise.all([
      page.waitForRequest(/\/api\/presale\/sponsor\/[^/]+\/execute$/, { timeout: 15_000 }),
      home.wallet.approve(),
    ]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await rail(page).getByRole("button", { name: /^Swap/ }).click();
    await dialog.getByRole("heading", { name: "Swap" }).waitFor();
  } finally {
    resume.resolve();
  }
  await expectTradeReceipt(page, /Bought .*MOON/, request);
});

test("desktop: an ambiguous curve Swap shows its pending receipt", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  await aggregatorDown(home.page);
  const page = await swapFor(home, CURVE_COIN);
  const dialog = swapDialog(page);
  await leastOut(dialog, CURVE_COIN).waitFor({ timeout: 15_000 });
  await page.route("**/api/presale/sponsor/*/execute", (route) => route.abort("connectionreset"));
  await dialog.getByRole("button", { name: `Buy ${CURVE_COIN}`, exact: true }).click();
  const request = await home.wallet.next(15_000);
  await home.wallet.approve();
  await expectTradeReceipt(page, /Buying\s+.?\s*MOON/, request);
  await dialog.getByRole("button", { name: /^(Status unknown|Checking your last buy)$/ }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Bought", exact: true }).count(), 0);
});

test("desktop: signed out, Swap opens sign-in", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("AUG").waitFor();
  // Before the session is known, Swap opens its window: a trader who is signed in does not wait for that.
  await waitForPress(home.page);
  await home.page.locator('[data-header-account="guest"]').waitFor({ timeout: 30_000 });
  await rail(home.page).getByRole("button", { name: /^Swap/ }).click();
  // The sign-in sheet with a Privy session, else the sign-in page: both head "Join Blast".
  await home.page.getByRole("heading", { name: "Join Blast" }).waitFor();
  assert.deepEqual(home.wallet.requests(), []);
  assert.deepEqual(await stub.trades(), []);
});

for (const [frame, before] of [["desktop", "a pool out for a moment"], ["desktop", "a price"], ["phone", "a price"]] as const) {
  test(`${frame}: after ${before}, a coin page's price refused as busy is asked for less and less, then a press brings it back`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, path: `/coin/${encodeURIComponent(COINS.AUG!.coinType)}` });
    const { page } = home;
    await aggregatorDown(page);
    const asked: number[] = [];
    let full = true;
    await page.route("**/api/social/trades/quote", async (route) => {
      if (!full) return route.fallback();
      asked.push(await page.evaluate(() => Date.now()));
      if (asked.length > 1) return route.fulfill({ status: 503, headers: { "retry-after": "1" }, json: { error: { code: "busy", message: "Busy." } } });
      if (before === "a price") return route.fallback();
      const { side, in_coin, out_coin, slippage_bps = 50 } = route.request().postDataJSON();
      return route.fulfill({ json: unpriced({ side, in_coin, out_coin, slippage_bps }, "pool_unavailable") });
    });
    if (frame === "phone") await page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Buy", exact: true }).tap({ timeout: 30_000 });
    const amount = page.locator("[data-coin-focus]").filter({ visible: true });
    await amount.waitFor({ timeout: 30_000 });
    // The form starts over once the page knows who is signed in. What is typed before that is lost.
    await page.getByText("Balance 25 USDC").filter({ visible: true }).waitFor({ timeout: 30_000 });
    await page.clock.install();
    // A browser's clock counts whole milliseconds. This one doesn't while a timer with a random wait fires, and
    // `BigInt(Date.now())` in the vesting notices then throws.
    await page.evaluate(() => { const now = Date.now; Date.now = () => Math.floor(now()); });
    await amount.fill("10");
    const press = page.locator("[data-trade]").filter({ visible: true });
    const again = press.filter({ hasText: "Price didn’t load. Try again" });
    const price = leastOut(page.locator("body"), "AUG").filter({ visible: true });
    if (before === "a price") {
      await price.waitFor({ timeout: 30_000 });
      await page.clock.runFor(60_000);
    }
    await page.getByText("Couldn’t get a price. Checking again…").filter({ visible: true }).waitFor({ timeout: 30_000 });
    assert.equal(await again.count(), 0, "it still asks by itself");
    await eventually(async () => {
      await page.clock.runFor(1_000);
      return await again.count() === 1;
    }, "the button offers another try", 90_000);
    assert.equal(asked.length, 7, "the first answer, then six refusals");
    const waits = asked.slice(2).map((at, index) => at - asked[index + 1]!);
    for (const [index, least] of [1_000, 2_000, 4_000, 8_000, 15_000].entries()) assert.ok(waits[index]! >= least, `wait ${index + 1}: ${waits[index]} ms`);
    assert.equal(await price.count(), 0, "a price nobody keeps current is gone");
    await page.clock.runFor(120_000);
    assert.equal(asked.length, 7, "nothing more by itself");
    assert.equal(await price.count(), 0);
    full = false;
    if (frame === "phone") await again.tap();
    else await again.click();
    await press.filter({ hasText: /^Buy .*AUG$/ }).waitFor({ timeout: 15_000 });
    await price.waitFor();
    await page.getByText("Couldn’t get a price").filter({ visible: true }).waitFor({ state: "hidden" });
    assert.equal(home.wallet.requests().length, 0, "the press only asks for the price");
  });
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: transaction delay lets you cancel a swap before the wallet signs`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true, transactionDelay: true });
    await aggregatorDown(home.page);
    const symbol = frame === "phone" ? CURVE_COIN : "AUG";
    const page = await swapFor(home, symbol);
    const dialog = swapDialog(page);
    await quotedOut(home, symbol);
    const buy = dialog.getByRole("button", { name: `Buy ${symbol}`, exact: true });
    const countdown = page.getByRole("dialog", { name: /^(Transaction|Swap) in [123]s/ });
    await buy.click();
    await countdown.waitFor({ timeout: 15_000 });
    const cancel = countdown.getByRole("button", { name: "Cancel", exact: true });
    if (frame === "phone") await cancel.tap();
    else {
      // Escape belongs to the window with the focus.
      await cancel.and(page.locator(":focus")).waitFor();
      await page.keyboard.press("Escape");
    }
    await countdown.waitFor({ state: "hidden" });
    await buy.waitFor();
    assert.equal(home.wallet.requests().length, 0);
    await passDoubleTap(page);
    await buy.click();
    await countdown.waitFor({ timeout: 15_000 });
    await countdown.getByText(/ in 1s$/).waitFor();
    assert.equal(home.wallet.requests().length, 0);
    const request = await home.wallet.next(10_000);
    assert.equal(request.kind, "signTransaction");
    assert.equal(home.wallet.requests().length, 1);
    await home.wallet.reject();
  });
}

for (const [frame, portfolio] of [["desktop", "current"], ["phone", "current"], ["desktop", "old"], ["desktop", "failed"]] as const) {
  test(`${frame}: Swap opens empty for a wallet that cannot spend the board's 10 SUI, with a ${portfolio} portfolio`, async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    const { page } = home;
    // Swap's own balance read is always the fresh one.
    await page.route(/\/api\/social\/.*balance_coin=/, async (route) => {
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replaceAll("140100000000", "6280000000") });
    });
    if (portfolio !== "old") await page.route(/\/api\/social\/me(?:\/portfolio(?:\?|$)|$)/, async (route) => {
      if (portfolio === "failed" && route.request().url().includes("/portfolio")) return route.fulfill({ status: 503, body: "{}" });
      const response = await route.fetch();
      return route.fulfill({ response, body: (await response.text()).replaceAll("140100000000", "6280000000") });
    });
    await page.reload();
    await home.row("MOON").waitFor();
    await waitForPress(page);
    // The wallet's coins are here once the header shows what they are worth.
    if (portfolio !== "failed") await page.locator(frame === "phone" ? ".mp" : '[data-header-balance="ready"]').filter({ hasText: "$" }).first().waitFor();
    await (frame === "phone" ? swapTab(page) : rail(page).getByRole("button", { name: /^Swap/ })).click();
    const dialog = swapDialog(page);
    await dialog.getByRole("heading", { name: "Swap" }).waitFor({ timeout: 15_000 });
    const amount = dialog.getByRole("textbox").first();
    await eventually(async () => await amount.inputValue() === "", "the board's amount leaves");
    // What the trader types stays.
    await amount.fill("10");
    await page.waitForTimeout(1_000);
    assert.equal(await amount.inputValue(), "10");
  });
}
