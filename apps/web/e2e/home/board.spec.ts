/**
 * The Snowflake board over Home (`social/app-home/board`): the hidden ways in, the ways out, and real presses through the
 * stub wallet. Every kind of swipe is in `board-hand.test.ts`; this has one of them on the browser's own scrolling.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CDPSession, Page } from "playwright-core";
import { openHome, waitForDesktopToolbar, waitForToast, type StubWallet } from "../lib/home.ts";

type Spot = Readonly<{ x: number; y: number }>;

const board = (page: Page) => page.getByRole("dialog", { name: "Board", exact: true });
const square = (page: Page, symbol: string) => board(page).locator("[data-buy-mode-coin]", { has: page.getByText(symbol, { exact: true }) });
const blastMode = (page: Page) => page.getByRole("group", { name: "Blast mode", exact: true });
const scrollPlace = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** Home's lists once took the way out of the board for a return, and moved Home two or three seconds after it. */
async function staysAt(page: Page, place: number) {
  await page.waitForTimeout(3_500);
  assert.equal(await scrollPlace(page), place);
}

async function middleOf(target: ReturnType<typeof square>): Promise<Spot> {
  const box = await target.boundingBox();
  assert.ok(box);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Presses a coin until it asks the wallet: a square that only just moved takes no press and says so. */
async function pressUntilAsked(wallet: StubWallet, press: () => Promise<void>) {
  for (let tries = 0; tries < 3; tries += 1) {
    await press();
    if (await wallet.next(6_000).then(() => true, () => false)) return;
  }
  assert.fail("the wallet was not asked");
}

async function finger(touch: CDPSession, from: Spot, { up = 0, heldMs = 60 }: Readonly<{ up?: number; heldMs?: number }> = {}) {
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; up && step <= 8; step += 1) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y - up * step / 8 }] });
    await new Promise((resolve) => setTimeout(resolve, 12));
  }
  await new Promise((resolve) => setTimeout(resolve, up ? 0 : heldMs));
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("desktop: * opens the board, each mouse button trades its own side, and Escape leads back to Home as it was", async (t) => {
  const { page, wallet, row, live } = await openHome(t, { frame: "desktop", signedIn: true });
  await waitForDesktopToolbar(page);
  await row("MOON").waitFor();
  await live();
  await page.evaluate(() => window.scrollTo({ top: 200, behavior: "instant" }));
  const place = await scrollPlace(page);
  assert.ok(place > 0);
  await page.locator("body").press("t");
  await blastMode(page).waitFor();

  await page.keyboard.type("*");
  const click = (symbol: string, button: "left" | "right") => pressUntilAsked(wallet, async () => {
    await square(page, symbol).waitFor();
    const { x, y } = await middleOf(square(page, symbol));
    await page.mouse.move(x, y);
    await page.waitForTimeout(700);
    await page.mouse.click(x, y, { button, delay: 60 });
  });
  await click("MOON", "left");
  await wallet.approve();
  await waitForToast(page, /bought/i);
  await click("AUG", "right");
  await wallet.approve();
  await waitForToast(page, /sold/i);

  await page.keyboard.press("Escape");
  await board(page).waitFor({ state: "detached" });
  await blastMode(page).waitFor();
  await staysAt(page, place);
  assert.equal(wallet.requests().length, 2, "one for each press");
});

test("phone: the held helmet opens the board, a swipe turns it and trades nothing, and a tap buys once", async (t) => {
  const { context, page, wallet, row, live } = await openHome(t, { frame: "phone", signedIn: true });
  const touch = await context.newCDPSession(page);
  // Home draws both of its layouts until it knows the width. Only then does it hear a press.
  await page.locator("[data-desktop-home]").waitFor({ state: "detached" });
  await row("MOON").waitFor();
  await live();
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "instant" }));
  const place = await scrollPlace(page);

  await finger(touch, await middleOf(page.locator("[data-board-door]").filter({ visible: true }).first()), { heldMs: 900 });
  await square(page, "MOON").waitFor();
  const turned = (top: "first" | "second") => page.waitForFunction((want) => {
    const boards = document.querySelector('[role="dialog"] [role="list"][aria-label="All coins"]')?.parentElement;
    return boards && (want === "first" ? boards.scrollTop === 0 : boards.scrollTop >= boards.clientHeight - 1);
  }, top);
  await turned("first");
  await finger(touch, { x: 195, y: 520 }, { up: 260 });
  await turned("second");
  await finger(touch, { x: 195, y: 260 }, { up: -260 });
  await turned("first");
  assert.equal(wallet.requests().length, 0);

  await pressUntilAsked(wallet, async () => {
    await page.waitForTimeout(700);
    await finger(touch, await middleOf(square(page, "MOON")));
  });
  await wallet.approve();
  await waitForToast(page, /bought/i);
  await board(page).getByRole("button", { name: "Exit" }).tap();
  await board(page).waitFor({ state: "detached" });
  await staysAt(page, place);
  assert.equal(wallet.requests().length, 1);
});
