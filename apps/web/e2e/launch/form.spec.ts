import assert from "node:assert/strict";
import test from "node:test";
import type { Locator, Page } from "playwright-core";

import { openHome } from "../lib/home.ts";

const field = (page: Page, path: string) => page.locator(`[data-f="${path}"]`);
const button = (page: Page, name: RegExp) => page.locator("[data-launch-page]").getByRole("button", { name });

async function settled(control: Locator) {
  await control.evaluate(async node => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(node.getAnimations({ subtree: true }).map(animation => animation.finished));
  });
}

async function checkComposition(card: Locator) {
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
    const first = finish.firstElementChild!.getBoundingClientRect();
    const last = action.previousElementSibling!.getBoundingClientRect();
    return {
      oneRule: dividers.length === 1 && dividers[0] === finish && getComputedStyle(finish).borderTopWidth === "1px",
      cardGap: gap(node),
      optionsGap: gap(node.querySelector('[data-f="first_buy"]')!.closest("fieldset")!.parentElement!),
      beforeCosts: (first.top - finish.getBoundingClientRect().top - 1) / rem,
      beforeAction: (action.getBoundingClientRect().top - last.bottom) / rem,
    };
  });
  assert.ok(layout.oneRule, "only the cost review has a structural hairline");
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
  test(`${frame}: independent launch settings, validation, and no preview rail`, async t => {
    const { page, wallet } = await openHome(t, { frame, path: "/launch", signedIn: true, theme: frame === "phone" ? "dark" : "light" });
    await page.setViewportSize(frame === "phone" ? { width: 390, height: 844 } : { width: 1221, height: 656 });
    const settings = page.locator("[data-launch-page]");
    await field(page, "name").waitFor();
    assert.equal(await page.locator("aside[data-shell-column]").count(), 0);
    assert.ok(await button(page, /^Preview/).isDisabled());
    await settings.getByText("Gas reserve", { exact: true }).waitFor();
    await button(page, /^Upload logo .*required/i).getByText("Required").waitFor();
    for (const path of ["name", "symbol"]) assert.equal(await field(page, path).getAttribute("aria-required"), "true");
    assert.equal(await field(page, "first_buy").getAttribute("aria-required"), null);
    for (const symbol of ["SUI", "USDC"]) {
      const pair = settings.getByRole("button", { name: symbol, exact: true });
      assert.equal(await pair.getAttribute("title"), symbol);
      assert.ok(await pair.locator("span svg").isVisible());
      const selected = symbol === "SUI";
      assert.equal(await pair.getAttribute("aria-pressed"), String(selected));
      assert.equal(await pair.locator(":scope > svg").count(), selected ? 1 : 0, "the current pair also has a checkmark");
      assert.equal(await pair.locator(".sr-only").textContent(), symbol);
    }
    const units = settings.locator('dl:not([aria-label]) dd [title="SUI"]');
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
    await button(page, /^Advanced/).click();
    const graduation = button(page, /^Graduation/);
    const fees = button(page, /^Fees/);
    await graduation.click();
    await visibleAboveBar(field(page, "virtual_quote"));
    await settled(settings);
    await field(page, "graduation_target").fill("6000");
    await field(page, "graduation_target").blur();
    await settings.getByText(/Target 6,000/).waitFor();
    await fees.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const before = (await fees.boundingBox())!;
    assert.ok(before.height >= 52 && before.height <= 56);
    await fees.click();
    await settled(settings);
    await checkComposition(settings.locator(".k-card").filter({ has: page.locator("[data-launch]") }));
    assert.equal(await graduation.getAttribute("aria-expanded"), "true");
    assert.ok(Math.abs((await fees.boundingBox())!.y - before.y) < 2, "opening Fees keeps the tapped row still");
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
      const label = (await settings.getByText("Adds up to", { exact: true }).boundingBox())!;
      const total = (await settings.getByText("110%", { exact: true }).boundingBox())!;
      assert.ok(Math.abs(label.y - total.y) < 3, "the fee total stays beside its label");
    }
    await fees.click();
    assert.match(await fees.innerText(), /110% total/);
    const pool = button(page, /^Pool/);
    await pool.click();
    await visibleAboveBar(field(page, "pool_fee"));
    assert.equal(await settings.locator('img[src*="bluefin"]').count() > 0, true);
    await field(page, "pool_fee").selectOption({ index: 0 });
    await button(page, /^Advanced/).click();
    await settled(settings);
    assert.match(await button(page, /^Advanced/).innerText(), /110% total/);
    // Only press on a verified invalid draft. This must reopen both nested panels.
    assert.ok(await settings.locator("[data-launch]").isDisabled());
    await settings.getByText("Fix the fees to launch.").click();
    await visibleAboveBar(settings.locator('[data-err="fee_total"]'));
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
  await row.waitFor();
  assert.match(await row.textContent() ?? "", /Your wallet or X account/);
  await row.press("Enter");
  await visibleAboveBar(recipient);
  await page.keyboard.press("Tab");
  assert.ok(await recipient.evaluate(node => node === document.activeElement));
  assert.equal(await recipient.getAttribute("placeholder"), "Your wallet");
  await recipient.fill("@bad-handle");
  await recipient.blur();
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
  assert.equal(await recipient.inputValue(), "@blastdotfun");
  await recipient.fill("");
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
    assert.equal(await recipient.inputValue(), changed ? "@bob" : "@alice");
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

test("keyboard and reduced motion: links, pair search, costs, preview and saved draft", async t => {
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
  await button(page, /^Description/).click();
  await button(page, /^Preview/).press("Enter");
  await page.getByRole("dialog").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.keyboard.press("Escape");
  await button(page, /^Preview/).and(page.locator(":focus")).waitFor();
  await name.fill("Northern Lights");
  await field(page, "symbol").fill("GLOW");
  for (const [path, value] of [["x_handle", "northern"], ["telegram", "northern"], ["site", "example.org"]] as const) {
    await field(page, path).click();
    const editor = page.getByRole("dialog").getByRole("textbox");
    await editor.fill(value);
    await editor.press("Enter");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  }
  const balance = settings.getByTitle("Wallet balance");
  await balance.waitFor();
  const reads: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/social/me/portfolio" || url.searchParams.has("balance_coin")) reads.push(request.url());
  });
  await button(page, /^USDC$/).click();
  assert.match(await balance.textContent() ?? "", /25 USDC/);
  assert.equal(await field(page, "first_buy").getAttribute("aria-label"), "Your first buy in USDC");
  for (const symbol of ["WAL", "DEEP"]) {
    await settings.locator("[data-more]").click();
    const search = page.getByRole("searchbox");
    await search.fill("missing");
    await page.getByText(/No coin matches/).waitFor();
    await search.fill(symbol);
    await page.getByRole("dialog").getByRole("button", { name: symbol }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.match(await settings.locator("[data-more]").innerText(), new RegExp(symbol));
    assert.equal(await balance.count(), 0, "an unknown holding must not show a zero or the last pair");
  }
  await button(page, /^SUI$/).click();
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
  await button(page, /^Preview/).click();
  const preview = page.getByRole("dialog");
  await preview.getByText("GLOW").waitFor();
  assert.equal(await preview.getByRole("link").count(), 3);
  assert.equal(await preview.getByRole("img", { name: "Post-quantum publishing" }).count(), 1);
  assert.doesNotMatch(await preview.innerText(), /Bonding|holders|MCap/);
  await page.keyboard.press("Escape");
  await page.reload();
  await button(page, /^Replace logo/).waitFor();
  assert.equal(await name.inputValue(), "Northern Lights");
  await button(page, /^Advanced/).click();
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

test("hidden amounts stay private in the first buy row", async t => {
  const { page } = await openHome(t, { frame: "desktop", path: "/launch", signedIn: true, storage: { "blast.hideBal": "true" } });
  await field(page, "first_buy").waitFor();
  await page.locator('[data-blast-ui][data-amounts="hidden"]').first().waitFor();
  await button(page, /^USDC$/).click();
  const form = page.locator("[data-launch-page]");
  assert.equal(await form.getByTitle("Wallet balance").count(), 0);
  assert.doesNotMatch(await form.textContent() ?? "", /140\.1 SUI|25 USDC/);
});

test("failed logo upload leaves the draft editable and the requirement visible", async t => {
  const { page, wallet } = await openHome(t, { frame: "phone", path: "/launch", signedIn: true });
  const action = page.locator("[data-launch]");
  await field(page, "name").fill("Northern Lights");
  await field(page, "symbol").fill("GLOW");
  await page.getByText("Add logo").waitFor();
  assert.ok(await action.isDisabled());
  await page.getByText("Add logo").click();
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
  await page.getByRole("button", { name: "Upload the logo again." }).waitFor();
  assert.ok(await action.isDisabled());
  assert.equal(await field(page, "symbol").inputValue(), "GLOW");
  assert.deepEqual(wallet.requests(), []);
});

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: loading space, shell breakpoints and final action clearance`, async t => {
    const { page } = await openHome(t, { frame, path: "/launch", signedIn: true, reducedMotion: true });
    const form = page.locator("[data-launch-page]");
    const action = form.locator("[data-launch]");
    const sizes = frame === "phone" ? [[390, 844], [320, 680], [407, 850]] : [[1440, 900], [1280, 800], [1221, 656], [1049, 610], [1014, 572], [768, 1024]];
    const card = form.locator(".k-card:visible").filter({ has: page.locator("[data-launch]") });
    await card.getByTitle("Wallet balance").waitFor();
    const hold = Promise.withResolvers<void>();
    const balance = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    await page.route(url => url.searchParams.has("balance_coin"), async route => {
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
      await action.getByRole("status", { name: "Checking SUI balance…" }).waitFor();
      assert.ok(await action.isDisabled());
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
    await card.getByText("Add name, ticker and logo").waitFor();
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
      await checkComposition(card);
      await action.evaluate(node => node.scrollIntoView({ block: "end", behavior: "instant" }));
      const nav = await page.locator("[data-shell-tabbar]").boundingBox();
      const rect = (await action.boundingBox())!;
      assert.ok(rect.y >= 0 && rect.y + rect.height <= (nav?.y ?? height), `${width}: Launch must clear the navigation`);
    }
  });
}
