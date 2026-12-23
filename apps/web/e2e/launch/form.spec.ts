import assert from "node:assert/strict";
import test from "node:test";
import type { Locator, Page } from "playwright-core";

import { openHome } from "../lib/home.ts";
import { VIEWER } from "../stub/board.ts";

const field = (page: Page, path: string) => page.locator(`[data-f="${path}"]`);
const button = (page: Page, name: RegExp) => page.locator("[data-launch-page]").getByRole("button", { name });

async function choosePair(page: Page, symbol: string) {
  await button(page, /^Trading pair,/).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox").fill(symbol);
  await dialog.getByRole("button", { name: new RegExp("^" + symbol + "(?: |$)") }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await field(page, "quote_type").getAttribute("aria-label"), "Trading pair, " + symbol);
}

async function settled(control: Locator) {
  await control.evaluate(async node => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished));
  });
}

async function checkComposition(card: Locator, size: 14 | 15 | 18) {
  const layout = await card.evaluate(node => {
    const action = node.querySelector("[data-launch]")!;
    const finish = action.parentElement!;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const gap = (el: Element) => parseFloat(getComputedStyle(el).rowGap) / rem;
    const dividers = [...node.querySelectorAll("div, dl, fieldset, hr")].filter(el => {
      if (el.clientWidth < node.clientWidth * 0.75 || el.matches("[data-ui-field], [data-ui-select]")) return false;
      const style = getComputedStyle(el);
      return parseFloat(style.borderTopWidth) || parseFloat(style.borderBottomWidth);
    });
    const overview = node.querySelector('dl[aria-label="Launch overview"]')!;
    const figure = getComputedStyle(overview.querySelector("dd")!);
    const pair = node.querySelector('[data-f="quote_type"]')!;
    const buy = node.querySelector('[data-f="first_buy"]')!.closest("[data-ui-field]")!;
    const trigger = pair.getBoundingClientRect();
    const field = buy.getBoundingClientRect();
    const first = finish.firstElementChild!.getBoundingClientRect();
    const last = action.previousElementSibling!.getBoundingClientRect();
    return {
      aligned: Math.abs(trigger.x - field.x) < 1 && Math.abs(trigger.width - field.width) < 1
        && Math.abs(trigger.height - field.height) < 1 && Math.abs(parseFloat(getComputedStyle(pair).borderRadius) - parseFloat(getComputedStyle(buy).borderRadius)) < 0.1,
      overviewBorder: getComputedStyle(overview).borderBottomWidth,
      figureSize: parseFloat(figure.fontSize) / rem,
      figureWeight: figure.fontWeight,
      grouped: dividers.length >= 3 && dividers.includes(finish) && getComputedStyle(finish).borderTopWidth === "1px",
      cardGap: gap(node),
      optionsGap: gap(node.querySelector('[data-f="first_buy"]')!.closest("fieldset")!.parentElement!),
      beforeCosts: (first.top - finish.getBoundingClientRect().top - 1) / rem,
      beforeAction: (action.getBoundingClientRect().top - last.bottom) / rem,
    };
  });
  assert.ok(layout.aligned, "Trading pair and First buy share edges, height and corners");
  assert.equal(layout.overviewBorder, "0px", "the overview fades into the fields");
  assert.ok(Math.abs(layout.figureSize - size / 16) < 0.001);
  assert.equal(layout.figureWeight, size === 18 ? "550" : "565");
  assert.ok(layout.grouped, "settings rows and payment keep their distinct boundaries");
  assert.ok(layout.cardGap >= 0.99 && layout.optionsGap >= 0.99, JSON.stringify(layout));
  assert.ok(layout.beforeCosts >= 1.49 && layout.beforeAction >= 0.99, JSON.stringify(layout));
}

async function visibleAboveBar(control: Locator) {
  await control.evaluate(node => new Promise<void>((resolve, reject) => {
    const until = performance.now() + 3000;
    function check() {
      const field = node.getBoundingClientRect();
      const nav = document.querySelector("[data-shell-tabbar]")?.getBoundingClientRect();
      const bottom = nav?.height ? nav.top : innerHeight;
      if (field.top >= 60 && field.bottom <= bottom - 15) resolve();
      else if (performance.now() > until) reject(new Error(`Field ${field.top}–${field.bottom}, navigation at ${bottom}`));
      else requestAnimationFrame(check);
    }
    check();
  }));
}

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: launch pair grid, filtering and selection`, async t => {
    const { page } = await openHome(t, { frame, path: "/launch", signedIn: true, theme: frame === "phone" ? "dark" : "light" });
    await page.setViewportSize(frame === "phone" ? { width: 390, height: 844 } : { width: 1221, height: 656 });
    const trigger = field(page, "quote_type");
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Choose a pair" });
    const search = dialog.getByRole("searchbox");
    await search.waitFor();
    await settled(dialog);
    const initialFocus = frame === "phone" ? dialog : search;
    assert.ok(await initialFocus.evaluate(node => node === document.activeElement), "open the phone grid without raising the keyboard");
    const tiles = dialog.locator("button[aria-pressed]");
    const boxes = await tiles.evaluateAll(nodes => nodes.map(node => {
      const { width, height, top } = node.getBoundingClientRect();
      return { width, height, top, fits: node.scrollWidth <= node.clientWidth };
    }));
    assert.equal(boxes.filter(box => box.top === boxes[0]!.top).length, frame === "phone" ? 3 : 5);
    assert.ok(boxes.every(box => Math.abs(box.width - box.height) < 1 && box.width >= 44 && box.fits));
    const symbols = await tiles.allInnerTexts();
    for (const symbol of ["LOFI", "BLUB", "MANIFEST", "ONE"]) assert.ok(symbols.includes(symbol));
    assert.equal(await dialog.getByRole("button", { pressed: true }).innerText(), "SUI");
    const start = await search.boundingBox();
    await search.fill("Just One Sui");
    assert.equal(await tiles.count(), 1);
    await search.fill("JustOneSui");
    assert.equal(await tiles.count(), 1);
    assert.deepEqual(await search.boundingBox(), start);
    await search.fill("no-such-pair");
    await dialog.getByRole("button", { name: "Clear search" }).click();
    assert.equal(await tiles.count(), boxes.length);
    await search.fill("$one");
    await dialog.getByRole("button", { name: "ONE Just One Sui" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await trigger.getAttribute("aria-label"), "Trading pair, ONE");
    await trigger.click();
    await dialog.getByRole("button", { name: "ONE Just One Sui", pressed: true }).waitFor();
  });

  test(`${frame}: a dip cannot inflate the suggested raise, and a pump respects the minimum`, async t => {
    const { page } = await openHome(t, { frame, path: "/launch", signedIn: true, theme: frame === "phone" ? "dark" : "light" });
    await page.route(url => url.pathname === "/api/social/prices" && url.searchParams.get("window") === "7d", route => {
      const coin = new URL(route.request().url()).searchParams.get("coin")!;
      const spot = coin.endsWith("::LOFI") ? "0.5" : coin.endsWith("::MANIFEST") ? "1.2" : "8";
      const now = Date.now();
      const points = Array.from({ length: 169 }, (_, i) => [now - (168 - i) * 3_600_000, i < 158 ? "1" : spot]);
      return route.fulfill({ json: {
        window: "7d", clock_ms: now, as_of: { checkpoint: 100, timestamp_ms: now, lag_ms: 0 },
        prices: [{ presale_id: null, coin_type: coin, tier: "1h", from_ms: points[0]![0], points,
          price_usd: spot, price_as_of_ms: now, price_24h_usd: "1", change_24h_bps: null, day_open_usd: null, day_open_ms: null }],
      } });
    });
    await button(page, /^Advanced/).click();
    const target = field(page, "graduation_target");
    const note = page.getByText(/500 SUI minimum applies/);
    await page.getByText(/Pyth price for SUI/).waitFor();
    await choosePair(page, "LOFI");
    // Sized from the live price, so each pair opens at $1,300 of market cap.
    await page.getByText(/live LOFI price/).waitFor();
    assert.equal((await target.inputValue()).replaceAll(",", ""), "6040");
    await choosePair(page, "MANIFEST");
    await page.getByText(/live MANIFEST price/).waitFor();
    assert.equal((await target.inputValue()).replaceAll(",", ""), "2520");
    assert.equal((await field(page, "virtual_quote").inputValue()).replaceAll(",", ""), "889.4");
    await choosePair(page, "ONE");
    await note.waitFor();
    // At $3.20 per SUI the 500-SUI floor is 1,600 ONE, above the 377 suggested at $8.
    assert.equal((await target.inputValue()).replaceAll(",", ""), "1600");
    await target.fill("2100");
    await note.waitFor({ state: "hidden" });
    await target.blur();
    assert.equal((await target.inputValue()).replaceAll(",", ""), "2100");
    // A long pause followed by another non-SUI pair must refresh the SUI side of the floor.
    const later = Date.now() + 180_000;
    await page.clock.setFixedTime(later);
    await page.route(url => url.pathname === "/api/social/prices" && url.searchParams.get("window") === "1h", route => {
      const coin = new URL(route.request().url()).searchParams.get("coin")!;
      return route.fulfill({ json: {
        window: "1h", clock_ms: later, as_of: { checkpoint: 200, timestamp_ms: later, lag_ms: 0 },
        prices: [{ presale_id: null, coin_type: coin, tier: "5m", from_ms: later - 3_600_000, points: [],
          price_usd: "8", price_as_of_ms: later, price_24h_usd: "1", change_24h_bps: null, day_open_usd: null, day_open_ms: null }],
      } });
    });
    await choosePair(page, "USDC");
    await page.getByText(/Based on \$1 per USDC/).waitFor();
    assert.equal((await target.inputValue()).replaceAll(",", ""), "4000");
  });

  test(`${frame}: independent launch settings, validation, and no preview rail`, async t => {
    const { page, wallet } = await openHome(t, { frame, path: "/launch", signedIn: true, theme: frame === "phone" ? "dark" : "light" });
    await page.setViewportSize(frame === "phone" ? { width: 390, height: 844 } : { width: 1221, height: 656 });
    const settings = page.locator("[data-launch-page]");
    await field(page, "name").waitFor();
    assert.equal(await page.locator("aside[data-shell-column]").count(), 0);
    assert.equal(await button(page, /^Preview|^Review/).count(), 0);
    await settings.getByText("Gas reserve", { exact: true }).waitFor();
    await button(page, /^Upload logo .*required/i).getByText("Required").waitFor();
    for (const path of ["name", "symbol"]) assert.equal(await field(page, path).getAttribute("aria-required"), "true");
    assert.equal(await field(page, "first_buy").getAttribute("aria-required"), null);
    assert.ok(await button(page, /^Trading pair, SUI/).isVisible());
    const units = settings.locator('dl[aria-label="Launch overview"] > div:nth-child(-n+2) dd [title="SUI"]');
    await units.nth(1).waitFor();
    assert.equal(await units.locator("svg").count(), 2);
    assert.deepEqual(await units.locator(".sr-only").allTextContents(), ["SUI", "SUI"]);
    await page.evaluate(() => document.fonts.ready);
    const offsets = await units.evaluateAll(marks => marks.map(mark => {
      const amount = document.createRange();
      amount.selectNodeContents(mark.closest("dd")!.firstChild!);
      const digits = amount.getBoundingClientRect();
      const drop = mark.querySelector("svg")!.getBoundingClientRect();
      return drop.y + drop.height / 2 - (digits.y + digits.height / 2);
    }));
    assert.ok(offsets.every(offset => Math.abs(offset) <= 1), `SUI must align with FDV digits (offsets: ${offsets})`);
    assert.equal(await field(page, "first_buy").getAttribute("aria-label"), "Your first buy in SUI");
    const balance = settings.getByTitle("Wallet balance");
    await balance.waitFor();
    assert.match(await balance.textContent() ?? "", /140\.1 SUI/);
    await field(page, "name").fill("Northern Lights");
    await field(page, "symbol").fill("GLOW");
    await settings.locator('input[type="file"]').setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
    await button(page, /^Replace logo/).waitFor();
    await checkLogoTile(page);
    await button(page, /^Advanced/).click();
    const curve = settings.getByRole("tab", { name: "Curve" });
    const fees = button(page, /^Creator fees/);
    assert.equal(await curve.getAttribute("aria-selected"), "true");
    await field(page, "virtual_quote").scrollIntoViewIfNeeded();
    await visibleAboveBar(field(page, "virtual_quote"));
    await settled(settings);
    await field(page, "graduation_target").fill("6000");
    await field(page, "graduation_target").blur();
    await button(page, /^Advanced.*6K/).waitFor();
    await settings.getByRole("tab", { name: "Supply" }).click();
    await fees.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const before = (await fees.boundingBox())!;
    assert.ok(before.height >= 52 && before.height <= 56);
    await fees.click();
    await settled(settings);
    await checkComposition(settings.locator(".k-card").filter({ has: page.locator("[data-launch]") }), frame === "phone" ? 15 : 18);
    assert.equal(await settings.getByRole("tab", { name: "Supply" }).getAttribute("aria-selected"), "true");
    assert.ok(Math.abs((await fees.boundingBox())!.y - before.y) < 2, "opening Fees keeps the tapped row still");
    await field(page, "creator_fee_bps").evaluate(el => el.scrollIntoView({ block: "center" }));
    await visibleAboveBar(field(page, "creator_fee_bps"));
    for (const path of ["curve_bps", "pool_bps", "creator_fee_bps", "holders_fee_bps", "auto_lp_fee_bps", "burn_fee_bps"]) {
      const input = field(page, path);
      const label = await input.evaluate((node: HTMLInputElement) => node.labels?.[0]?.textContent);
      assert.ok(label && (await input.getAttribute("aria-label"))?.startsWith(label), path);
    }
    await field(page, "creator_fee_bps").fill("60");
    await field(page, "creator_fee_bps").blur();
    if (frame === "phone") {
      await page.setViewportSize({ width: 320, height: 680 });
      const total = settings.getByText("Adds up to 110%", { exact: true });
      assert.ok(await total.isVisible());
      assert.ok(await settings.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await fees.click();
    assert.match(await fees.innerText(), /110% total/);
    const pool = settings.getByRole("tab", { name: "Pool" });
    await pool.click();
    await field(page, "pool_fee").evaluate(el => el.scrollIntoView({ block: "center" }));
    await visibleAboveBar(field(page, "pool_fee"));
    assert.equal(await settings.locator('img[src*="bluefin"]').count() > 0, true);
    // Finish this draft's autosave before the next browser context resets the shared fixture.
    const poolFee = field(page, "pool_fee");
    const nextFee = await poolFee.locator("option:not(:checked)").first().getAttribute("value");
    assert.ok(nextFee);
    const savedPool = page.waitForResponse(response => {
      const request = response.request();
      return request.method() === "PUT" && request.url().includes("/me/launches/") &&
        request.postDataJSON()?.draft?.pool_fee === Number(nextFee);
    });
    await poolFee.selectOption(nextFee);
    await button(page, /^Advanced/).click();
    await settled(settings);
    assert.doesNotMatch(await button(page, /^Advanced/).innerText(), /110% total/);
    // Only press on a verified invalid draft. This must only reopen Creator fees.
    await settings.locator("[data-launch]").getByText("Fix the fees to launch").click();
    await visibleAboveBar(settings.locator('[data-err="fee_total"]'));
    assert.equal(await button(page, /^Advanced/).getAttribute("aria-expanded"), "false");
    assert.ok((await savedPool).ok());
    assert.deepEqual(wallet.requests(), []);
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await settings.evaluate(node => document.documentElement.scrollWidth <= innerWidth && node.getBoundingClientRect().width <= 720), true);
  });
}

test("creator fees offer X before Advanced and preserve a separate recipient across reload", async t => {
  const { page, wallet } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true, reducedMotion: true });
  await page.setViewportSize({ width: 320, height: 680 });
  const row = button(page, /^Creator fees/);
  const recipient = field(page, "creator_fee_recipient");
  await field(page, "name").fill("Northern Lights");
  await field(page, "symbol").fill("GLOW");
  await page.locator('[data-launch-page] input[type="file"]').setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
  await button(page, /^Replace logo/).waitFor();
  assert.match(await row.textContent() ?? "", /Your wallet/);
  await row.press("Enter");
  await settled(page.locator("[data-creator-destination]"));
  await visibleAboveBar(recipient);
  const position = (await recipient.boundingBox())!.y;
  // A locator click can scroll the segment to the viewport center before pointerdown.
  // Tap the already visible button so the measurement covers only the app's movement.
  const x = await page.getByRole("radio", { name: "X account", exact: true }).boundingBox();
  assert.ok(x);
  await page.mouse.click(x.x + x.width / 2, x.y + x.height / 2);
  await field(page, "creator_fee_recipient").and(page.getByLabel("Creator X handle", { exact: true })).waitFor();
  const moved = (await recipient.boundingBox())!.y - position;
  assert.ok(Math.abs(moved) < 2, `Changing recipient mode moved the input by ${moved}px`);
  await recipient.fill("@bad-handle");
  await recipient.blur();
  assert.equal(await recipient.getAttribute("aria-invalid"), null);
  await page.locator("[data-launch]").click();
  await recipient.and(page.locator(":focus")).waitFor();
  assert.equal(await recipient.getAttribute("aria-invalid"), "true");
  await visibleAboveBar(page.locator('[data-err="creator_fee_recipient"]'));
  await row.click();
  assert.match(await row.innerText(), /Check recipient/);
  assert.equal(await button(page, /^Advanced/).getAttribute("aria-expanded"), "false");
  await row.click();
  const saved = page.waitForResponse(response => {
    const request = response.request();
    return request.method() === "PUT" && request.url().includes("/me/launches/") &&
      request.postDataJSON()?.draft?.creator_fee_recipient === "@blastdotfun";
  });
  await recipient.fill("@blastdotfun");
  await recipient.blur();
  assert.equal(await recipient.getAttribute("aria-invalid"), null);
  assert.equal((await saved).request().postDataJSON().draft.x_handle, "");
  await page.reload({ waitUntil: "domcontentloaded" });
  await button(page, /^Creator fees.*@blastdotfun/).waitFor();
  await row.click();
  assert.equal(await recipient.inputValue(), "blastdotfun");
  await page.getByRole("radio", { name: "Wallet", exact: true }).click();
  await row.click();
  assert.match(await row.textContent() ?? "", /Your wallet/);
  assert.deepEqual(wallet.requests(), []);
});

for (const changed of [false, true]) {
  test(`rejected X recipient returns focus after the sheet closes (other tab changed recipient: ${changed})`, async t => {
    const { page, wallet } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true, reducedMotion: changed });
    const settings = page.locator("[data-launch-page]");
    const recipient = field(page, "creator_fee_recipient");
    // The local fixture has no publish endpoint. Refuse every plan before any wallet request.
    let attempts = 0;
    await page.route("**/me/launches/*/publish*", route => {
      attempts++;
      return route.fulfill({ status: 422, json: { error: { code: "creator_x_not_found" } } });
    });
    await field(page, "name").fill("Northern Lights");
    await field(page, "symbol").fill("GLOW");
    await settings.locator('input[type="file"]').setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
    await button(page, /^Replace logo/).waitFor();
    await button(page, /^Creator fees/).click();
    const saved = page.waitForResponse(response => response.request().method() === "PUT" &&
      response.url().includes("/me/launches/") && response.request().postDataJSON()?.draft?.creator_fee_recipient === "@alice");
    await recipient.fill("@alice");
    const stored = await (await saved).json();
    if (changed) {
      await page.route(url => /\/me\/launches\/[^/]+$/.test(url.pathname), route => route.request().method() === "GET"
        ? route.fulfill({ json: { ...stored, version: stored.version + 1, draft: { ...stored.draft, creator_fee_recipient: "@bob" } } })
        : route.fallback());
    }
    await settings.locator("[data-launch]").click();
    await page.locator('[data-f="creator_fee_recipient"]:focus').waitFor({ timeout: 10000 });
    await visibleAboveBar(recipient);
    assert.equal(await page.locator("[data-sheet-scrim]:visible").count(), 0);
    assert.equal(await recipient.inputValue(), changed ? "bob" : "alice");
    assert.equal(await recipient.getAttribute("aria-invalid"), changed ? null : "true");
    assert.equal(await settings.getByText("X account @alice not found.").count(), changed ? 0 : 1);
    assert.equal(attempts, 1);
    if (!changed) {
      await button(page, /^Retry launch$/).click();
      await page.locator('[data-f="creator_fee_recipient"]:focus').waitFor({ timeout: 10000 });
      assert.equal(attempts, 2, "retry rechecks the same handle with the server");
    }
    assert.deepEqual(wallet.requests(), []);
  });
}

test("keyboard and reduced motion: links, pair search, costs, reset and saved draft", async t => {
  const { page } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true, theme: "light", reducedMotion: true });
  await page.setViewportSize({ width: 320, height: 680 });
  const settings = page.locator("[data-launch-page]");
  const name = field(page, "name");
  await name.fill("N".repeat(64));
  await field(page, "symbol").fill("G".repeat(32));
  await button(page, /^Upload logo/).waitFor();
  await button(page, /^Description/).press("Enter");
  await field(page, "description").fill("Northern skies");
  await field(page, "description").press("Shift+Tab");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await name.fill("Northern Lights");
  await field(page, "symbol").fill("GLOW");
  for (const [path, value] of [["x_handle", "northern"], ["telegram", "northern"], ["site", "example.org"]] as const) {
    await field(page, path).fill(value);
  }
  await button(page, /^Description/).click();
  const balance = settings.getByTitle("Wallet balance");
  await balance.waitFor();
  const reads: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/social/me/portfolio" || url.searchParams.has("balance_coin")) reads.push(request.url());
  });
  const overview = settings.locator('dl[aria-label="Launch overview"] dd');
  const amounts = () => overview.evaluateAll(rows => rows.slice(0, 2).map(row => row.firstChild?.textContent?.trim()));
  await overview.nth(1).locator('[title="SUI"]').waitFor();
  const [opening, graduation] = await amounts();
  await choosePair(page, "USDC");
  await overview.nth(1).locator('[title="USDC"]').waitFor();
  assert.equal(await overview.first().locator('[title="USDC"]').count(), 1);
  const [newOpening, newGraduation] = await amounts();
  assert.notEqual(newOpening, opening);
  assert.notEqual(newGraduation, graduation);
  assert.equal(await overview.last().locator('[title="SUI"]').count(), 1, "publishing still requires SUI");
  assert.match(await balance.textContent() ?? "", /25 USDC/);
  assert.equal(await field(page, "first_buy").getAttribute("aria-label"), "Your first buy in USDC");
  for (const symbol of ["WAL", "DEEP"]) {
    await field(page, "quote_type").click();
    const search = page.getByRole("searchbox");
    await search.fill("missing");
    await page.getByText(/No matching coins/).waitFor();
    await search.fill(symbol);
    await page.getByRole("dialog").getByRole("button", { name: symbol }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.match(await field(page, "quote_type").innerText(), new RegExp(symbol));
    assert.equal(await balance.count(), 0, "an unknown holding must not show a zero or the last pair");
  }
  await choosePair(page, "SUI");
  await field(page, "first_buy").fill("0.1");
  await settings.getByText(/<0\.1% of target/).waitFor();
  await field(page, "first_buy").fill("100");
  await settings.getByText(/^10\.6% of target$/).waitFor();
  assert.doesNotMatch(await settings.innerText(), /You get at least|Min\. received/);
  assert.deepEqual(reads, [], "changing pairs and entering the buy must not fetch balances");
  assert.ok(await settings.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const quantum = settings.getByRole("switch", { name: "Post-quantum publishing" });
  await settings.getByText(/^\+2.5/).first().waitFor();
  await quantum.click();
  assert.equal(await quantum.getAttribute("aria-checked"), "true");
  assert.equal(await settings.getByText("Gas reserve", { exact: true }).count(), 0);
  const upload = page.waitForResponse(response => response.url().includes("/logo?") && response.request().method() === "PUT");
  await settings.locator('input[type="file"]').setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
  assert.ok((await upload).ok());
  await settings.getByText("Network gas", { exact: true }).waitFor();
  await settings.getByText("At signing", { exact: true }).waitFor();
  assert.doesNotMatch(await settings.innerText(), /Blast covers publishing gas|Your wallet pays registration/);
  await page.reload();
  await button(page, /^Replace logo/).waitFor();
  assert.equal(await name.inputValue(), "Northern Lights");
  await button(page, /^Description/).click();
  assert.equal(await field(page, "x_handle").inputValue(), "northern");
  await button(page, /^Description/).click();
  assert.equal(await button(page, /^Advanced/).getAttribute("aria-expanded"), "false");
  const reset = button(page, /^Reset draft/);
  await reset.click();
  await button(page, /^Upload logo/).waitFor();
  await reset.waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), "");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const toast = page.locator("[data-sonner-toast]").filter({ has: undo });
  await settled(toast);
  const title = await toast.getByText("Draft reset", { exact: true }).boundingBox();
  const action = await undo.boundingBox();
  const dismiss = await toast.getByRole("button", { name: "Dismiss" }).boundingBox();
  assert.ok(title && action && dismiss);
  assert.ok(title.x + title.width <= action.x && action.x + action.width <= dismiss.x);
  assert.ok(Math.abs(title.y + title.height / 2 - action.y - action.height / 2) < 1);
  assert.ok(Math.min(action.width, action.height, dismiss.width, dismiss.height) >= 44);
  await undo.click();
  await button(page, /^Replace logo/).waitFor();
  assert.equal(await name.inputValue(), "Northern Lights");
  await page.getByText("Restored draft saved").waitFor();
  await page.reload();
  await button(page, /^Replace logo/).waitFor();
  assert.equal(await field(page, "symbol").inputValue(), "GLOW");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("First buy keeps large and tiny balances on one line and reveals the exact amount without editing", async t => {
  const { page, wallet } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true, reducedMotion: true });
  const input = field(page, "first_buy");
  const balance = page.getByTitle("Wallet balance");
  await balance.waitFor();
  let atoms = "";
  await page.route(url => url.searchParams.has("balance_coin"), route => route.fulfill({ json: {
    address: VIEWER.address, coin_type: new URL(route.request().url()).searchParams.get("balance_coin"), atoms, as_of_ms: Date.now(),
  } }));
  for (const [raw, short, exact] of [
    ["18446744073709551615", "18.44B", "18,446,744,073.709551615"],
    ["1", "<0.01", "0.000000001"],
  ]) {
    atoms = raw;
    await page.reload({ waitUntil: "domcontentloaded" });
    await balance.getByText(short, { exact: false }).first().waitFor();
    const before = await input.inputValue();
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const rect = (await balance.boundingBox())!;
      const box = (await input.boundingBox())!;
      assert.ok(rect.x + rect.width <= box.x && rect.height <= 28, JSON.stringify({ width, rect, box }));
      assert.ok(await balance.evaluate(node => node.scrollWidth <= node.clientWidth && document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize({ width: 320, height: 680 });
    await balance.tap();
    const detail = page.getByRole("dialog", { name: "Wallet balance" });
    await detail.waitFor();
    assert.equal(await detail.textContent(), exact + " SUI");
    const bounds = (await detail.boundingBox())!;
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320);
    const inputBox = (await input.boundingBox())!;
    assert.ok(bounds.y >= inputBox.y + inputBox.height || bounds.y + bounds.height <= inputBox.y, "the exact figure clears the input");
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    assert.equal(await input.inputValue(), before);
  }
  assert.deepEqual(wallet.requests(), []);
});

test("hidden amounts stay private in the first buy row", async t => {
  const { page } = await openHome(t, { frame: "desktop", path: "/launch", signedIn: true, storage: { "blast.hideBal": "true" } });
  await field(page, "first_buy").waitFor();
  await page.locator('[data-blast-ui][data-amounts="hidden"]').first().waitFor();
  await choosePair(page, "USDC");
  const form = page.locator("[data-launch-page]");
  assert.equal(await form.getByTitle("Wallet balance").count(), 0);
  assert.doesNotMatch(await form.textContent() ?? "", /140\.1 SUI|25 USDC/);
});

async function checkLogoTile(page: Page) {
  const size = await field(page, "logo").evaluate(tile => {
    const button = tile.getBoundingClientRect();
    const content = tile.firstElementChild!.getBoundingClientRect();
    const column = tile.parentElement!.getBoundingClientRect();
    return [button.width, button.height, content.width, content.height, column.width];
  });
  assert.ok(size[0] >= 88 && size.every(n => Math.abs(n - size[0]) < 1),
    `The logo must fill its square column at ${page.viewportSize()?.width}px: ${size}`);
}

async function checkLogoError(page: Page, maxLines: number) {
  const error = page.locator("#cr-error-logo");
  await error.waitFor();
  const bounds = await error.evaluate(node => {
    const button = document.querySelector('[data-f="logo"]')!.getBoundingClientRect();
    const text = node.getBoundingClientRect();
    return {
      below: text.top >= button.bottom,
      contained: text.left >= button.left - 1 && text.right <= button.right + 1,
      lines: Math.round(text.height / parseFloat(getComputedStyle(node).lineHeight)),
    };
  });
  assert.ok(bounds.below && bounds.contained && bounds.lines > 0 && bounds.lines <= maxLines,
    `Logo error must fit beneath the picker at ${page.viewportSize()?.width}px: ${JSON.stringify(bounds)}`);
}

test("missing logo stays below the picker alongside name and ticker errors", async t => {
  const { page } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true });
  await button(page, /^Add name, ticker and logo/).waitFor();
  for (const path of ["logo", "name", "symbol"]) {
    await field(page, path).focus();
    await field(page, path).blur();
    assert.equal(await field(page, path).getAttribute("aria-invalid"), null);
    assert.equal(await page.locator(`#cr-error-${path}`).textContent(), "");
  }
  await page.locator("[data-launch]").click();
  for (const path of ["logo", "name", "symbol"]) {
    await page.locator(`#cr-error-${path}`).waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 760, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await checkLogoTile(page);
    await checkLogoError(page, 1);
  }
  await field(page, "name").fill("Northern Lights");
  assert.equal(await field(page, "name").getAttribute("aria-invalid"), null);
  assert.equal(await field(page, "symbol").getAttribute("aria-invalid"), "true");
});

test("failed logo upload leaves the draft editable and the requirement visible", async t => {
  const { page, wallet } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true });
  const action = page.locator("[data-launch]");
  await field(page, "name").fill("Northern Lights");
  await field(page, "symbol").fill("GLOW");
  await action.getByText("Add logo").click();
  await field(page, "logo").and(page.locator(":focus")).waitFor();
  assert.equal(await field(page, "logo").getAttribute("aria-describedby"), "cr-error-logo");
  assert.equal(await field(page, "logo").getAttribute("aria-invalid"), "true");
  const hold = Promise.withResolvers<void>();
  await page.route("**/api/social/me/launches/*/logo?*", async route => {
    await hold.promise;
    await route.fulfill({ status: 422, json: { error: { code: "invalid_logo", message: "Invalid logo" } } });
  });
  try {
    await page.locator('[data-launch-page] input[type="file"]').setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
    await button(page, /^Uploading logo/).waitFor();
    assert.ok(await action.isDisabled());
  } finally {
    hold.resolve();
  }
  await button(page, /^Upload logo/).waitFor();
  await action.getByText("Upload the logo again").waitFor();
  await checkLogoError(page, 2);
  assert.equal(await field(page, "symbol").inputValue(), "GLOW");
  assert.deepEqual(wallet.requests(), []);
});

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: loading space, shell breakpoints and final action clearance`, async t => {
    const { page } = await openHome(t, { frame, path: "/launch", signedIn: true, reducedMotion: true });
    const form = page.locator("[data-launch-page]");
    const action = form.locator("[data-launch]");
    const sizes = frame === "phone" ? [[390, 844], [320, 680], [360, 800], [407, 850]] : [[1440, 900], [1280, 800], [1221, 656], [1049, 610], [1014, 572], [768, 1024]];
    const card = form.locator(".k-card:visible").filter({ has: page.locator("[data-launch]") });
    await card.getByTitle("Wallet balance").waitFor();
    const overview = card.locator('dl[aria-label="Launch overview"]');
    for (const mode of [{ contrast: "more" }, { forcedColors: "active" }] as const) {
      await page.emulateMedia({ contrast: "no-preference", forcedColors: "none", ...mode });
      assert.equal(await overview.evaluate(node => getComputedStyle(node).borderBottomWidth), "1px", JSON.stringify(mode));
    }
    await page.emulateMedia({ contrast: "no-preference", forcedColors: "none" });
    const hold = Promise.withResolvers<void>();
    const balance = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    await page.route(url => url.searchParams.has("balance_coin"), async route => {
      reading.resolve();
      await balance.promise;
      await route.fallback();
    });
    await page.route("**/api/social/me/launches*", async route => {
      requested.resolve();
      await hold.promise;
      await route.fallback();
    }, { times: 1 });
    const heights = new Map<number, number>();
    const loading = page.locator('[data-launch-step] [aria-label="Loading launch settings"]:visible');
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await requested.promise;
      await loading.waitFor();
      await page.evaluate(() => document.fonts.ready);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        heights.set(width, await loading.evaluate(node => node.getBoundingClientRect().height));
      }
      hold.resolve();
      await reading.promise;
      // What is missing does not wait for the balance.
      await action.filter({ hasText: "Add name, ticker and logo" }).waitFor();
      assert.equal(await card.getByTitle("Wallet balance").count(), 0, "the balance is still being read");
      assert.equal(await button(page, /^Check draft/).count(), 0);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const checking = await card.evaluate(node => node.getBoundingClientRect().height);
        assert.ok(Math.abs(heights.get(width)! - checking) < 4, `${width}: loading ${heights.get(width)}, checking ${checking}`);
      }
    } finally {
      hold.resolve();
      balance.resolve();
    }
    await card.getByTitle("Wallet balance").waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      const bounds = await card.evaluate(node => {
        const { width, height, x, y } = node.getBoundingClientRect();
        const rail = document.querySelector("[data-shell-rail]")!.getBoundingClientRect().right;
        // The shell reserves a stable scrollbar gutter even when the form fits.
        const offset = x + width / 2 - (document.body.getBoundingClientRect().right + rail) / 2;
        return { width, height, y, offset };
      });
      assert.ok(Math.abs(heights.get(width)! - bounds.height) < 4, `${width}: loading ${heights.get(width)}, ready ${bounds.height}`);
      assert.ok(bounds.width <= 720 && bounds.y > 0);
      assert.ok(Math.abs(bounds.offset) <= 1, `${width}: form is off center by ${bounds.offset}px`);
      assert.ok(await form.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await checkComposition(card, width < 360 ? 14 : width < 768 ? 15 : 18);
      await action.evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
      const nav = await page.locator("[data-shell-tabbar]").evaluateAll(nodes => nodes[0]?.getBoundingClientRect().top);
      if (frame === "phone") assert.ok(nav, "Home navigation is present on mobile");
      const rect = (await action.boundingBox())!;
      assert.ok(rect.y >= 0 && rect.y + rect.height <= (nav ?? height), `${width}: Launch must clear the navigation`);
    }
  });
}

test("phone Launch: both guest controls open sign-in with a return to Launch", async t => {
  const { page, wallet } = await openHome(t, { frame: "phone", path: "/launch", reducedMotion: true });
  const launch = page.url();
  const sheet = page.getByRole("dialog", { name: "Join Blast" });
  async function checkSignIn() {
    if (process.env.E2E_HEADER_SIGN_IN === "1") {
      await sheet.waitFor();
      assert.equal(page.url(), launch);
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "hidden" });
    } else {
      await page.getByRole("region", { name: "Join Blast" }).waitFor();
      const url = new URL(page.url());
      assert.equal(url.pathname, "/sign-in");
      assert.equal(url.searchParams.get("next"), "/launch");
      await page.goBack();
    }
    assert.equal(page.url(), launch);
  }
  await page.locator("[data-shell-topbar] [data-header-sign-in]:visible").click();
  await checkSignIn();
  await page.getByRole("navigation", { name: "Main", exact: true })
    .getByRole("button", { name: "Profile menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign in", exact: true }).click();
  await checkSignIn();
  assert.deepEqual(wallet.requests(), []);
});
