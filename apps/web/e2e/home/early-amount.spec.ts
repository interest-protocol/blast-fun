import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page } from "playwright-core";

import { COINS, openHome } from "../lib/home.ts";

const ACCOUNT = "**/api/social/me";

type Frame = "desktop" | "phone";

/** Each answer about the account waits for `answer`. */
async function holdAccount(page: Page, answer: () => Promise<"fail" | "pass">) {
  await page.route(ACCOUNT, async (route) => {
    if (await answer() === "fail") await route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } });
    else await route.fallback();
  });
}

/** Sell 1.5 AUG, typed on a page that asked who is signed in and has no answer. */
async function typeEarly(page: Page, frame: Frame) {
  await page.reload({ waitUntil: "commit" });
  // Listened for once the old page is gone, so a request of that one does not count.
  const asked = page.waitForRequest(ACCOUNT, { timeout: 60_000 });
  if (frame === "phone") await page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Sell", exact: true }).tap({ timeout: 60_000 });
  const form = frame === "phone" ? page.getByRole("dialog").last() : page.locator('section[aria-label="Trade"]');
  if (frame === "desktop") await form.getByRole("tab", { name: "Sell", exact: true }).click({ timeout: 60_000 });
  const amount = form.getByRole("textbox").first();
  await amount.fill("1.5");
  await asked;
  return { form, amount };
}

for (const frame of ["desktop", "phone"] as const) for (const how of ["arrives", "fails first, then arrives"] as const) {
  test(`${frame}: an amount typed before the page knows who is signed in stays when the account ${how}`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, path: `/coin/${encodeURIComponent(COINS.AUG!.coinType)}`, reducedMotion: true });
    const known = Promise.withResolvers<void>();
    t.after(() => known.resolve());
    let failing = how !== "arrives";
    // Only a failure this page got counts: one for the page before the reload goes nowhere.
    page.on("response", (response) => { if (response.status() === 503 && new URL(response.url()).pathname === "/api/social/me") failing = false; });
    await holdAccount(page, async () => {
      await known.promise;
      return failing ? "fail" : "pass";
    });
    const { form, amount } = await typeEarly(page, frame);
    assert.equal(await form.locator("[data-trade]").filter({ visible: true }).getAttribute("aria-disabled"), "true", "nothing can be pressed yet");
    // The account's answer, and then the wallet read that only an account with a name asks for.
    let named = false;
    const answered = page.waitForResponse((response) => {
      const { pathname, searchParams } = new URL(response.url());
      if (pathname === "/api/social/me" && response.status() === 200) named = true;
      return named && pathname === "/api/social/me/wallet" && searchParams.has("identity");
    }, { timeout: 60_000 });
    known.resolve();
    await answered;
    await form.getByText(/^Balance\s+[\d,.]+/).first().waitFor({ timeout: 30_000 });
    assert.equal(await amount.inputValue(), "1.5");
    assert.equal(await amount.evaluate((field) => field === document.activeElement), true, "the cursor stays in the field");
    assert.equal(await form.getByRole("tab", { name: "Sell", exact: true }).getAttribute("aria-selected"), "true");
  });
}
