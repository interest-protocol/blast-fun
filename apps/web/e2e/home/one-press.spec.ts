/**
 * A press on a button that spends money asks the wallet once, however it is made: a double tap, or an Enter held down.
 * A right-click spends nothing. A new way to spend belongs in `SPENDS`.
 */
import assert from "node:assert/strict";
import test from "node:test";

import type { Locator } from "playwright-core";

import { type Frame, FRAMES, type Home, openHome, passDoubleTap, waitForDesktopToolbar } from "../lib/home.ts";

type Press = Readonly<{ asks: 0 | 1; press: (button: Locator) => Promise<void> }>;

const PRESSES: Readonly<Record<string, Press>> = {
  "a right-click": { asks: 0, press: (button) => button.click({ button: "right" }) },
  "a double tap": { asks: 1, press: (button) => button.dblclick({ delay: 20 }) },
  "a held Enter": {
    asks: 1,
    press: async (button) => {
      const { keyboard } = button.page();
      await button.focus();
      // Every call after the first is one of the keyboard's own repeats.
      for (let times = 0; times < 8; times++) await keyboard.down("Enter");
      await keyboard.up("Enter");
    },
  },
};

const FRIEND = `0x${"5c3e9a2c7e0b3d".padEnd(64, "9")}`;

const READY = ':not([aria-disabled="true"]):not([data-wallet-pending])';

/** Each brings its button to the point where one press spends. */
const SPENDS: Readonly<Record<string, (home: Home, frame: Frame) => Promise<Locator>>> = {
  "Quick Buy": async (home, frame) => {
    await home.page.locator(frame === "desktop" ? "[data-phone-home]" : "[data-desktop-home]").waitFor({ state: "detached" });
    if (frame === "desktop") await waitForDesktopToolbar(home.page);
    await home.live();
    if (frame === "desktop") {
      // A computer shows a row's button under the pointer.
      await home.row("AUG").hover();
      return home.buyButton("AUG").and(home.page.locator(READY));
    }
    const button = home.page.getByRole("button", { name: /^Quick buy [\d.]+ SUI of / }).and(home.page.locator(READY)).first();
    await button.scrollIntoViewIfNeeded();
    return button;
  },
  Withdraw: async ({ page }, frame) => {
    if (frame === "desktop") {
      await page.locator('[data-header-balance="ready"]').click({ timeout: 20_000 });
      await page.locator("#pf-sheet").getByRole("button", { name: "Withdraw", exact: true }).click();
    } else {
      await page.locator(".mp").first().click({ timeout: 20_000 });
      await page.locator("#wl-sheet .wl-acts").getByRole("button", { name: "Withdraw" }).click();
    }
    await page.getByRole("searchbox", { name: "Search your coins" }).fill("sui");
    await page.locator(".ws-cr", { hasText: "SUI" }).first().click();
    await page.locator("#ws-wd-amt").waitFor();
    await page.locator("#ws-wd-amt").fill("2");
    await page.locator("#ws-wd-to").fill(FRIEND);
    // It waits for the account's Undo choice, and an Enter before that spends nothing.
    return page.locator("#ws-wd-go").and(page.locator(READY));
  },
};

for (const frame of Object.keys(FRAMES) as Frame[]) {
  for (const [spend, ready] of Object.entries(SPENDS)) {
    for (const [name, { asks, press }] of Object.entries(PRESSES)) {
      test(`${frame}: ${name} on ${spend} asks the wallet ${asks ? "once" : "nothing"}`, async (t) => {
        const home = await openHome(t, { frame, signedIn: true });
        await press(await ready(home, frame));
        if (asks) await home.wallet.next(15_000);
        // A second request would come as fast as the first one did.
        await passDoubleTap(home.page);
        await passDoubleTap(home.page);
        assert.equal(home.wallet.requests().length, asks);
      });
    }
  }
}
