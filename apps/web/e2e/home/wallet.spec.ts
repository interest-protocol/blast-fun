/**
 * The Home wallet: the desktop dialog (`#wal-sheet`: Deposit, Withdraw, Bridge) and the phone wallet sheet
 * (`#wl-sheet`) with its flow sheet (`#ws-sheet`), against the stub's wallet (140.1 SUI, 25 USDC, MOON, SNOW, AUG).
 * The stub wallet records each signing request; nothing reaches a chain.
 * A withdrawal builds against the stub's Sui node (`stub/fullnode.ts`), which also resolves pal.sui.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import { openHome, VIEWER, type Frame, type Home } from "../lib/home.ts";

const FRIEND = `0x${"5c3e9a2c7e0b3d".padEnd(64, "9")}`;

const dialog = (page: Page) => page.locator("#wal-sheet");
const flow = (page: Page) => page.locator("#ws-sheet");
const panel = (page: Page, frame: Frame) => (frame === "desktop" ? dialog(page) : flow(page));

/** Opens the wallet from the desktop portfolio drawer or phone wallet pill, then selects the requested action. */
async function openWallet(home: Home, frame: Frame, tab: "Deposit" | "Withdraw" | "Bridge") {
  const { page } = home;
  if (frame === "desktop") {
    await page.locator('[data-header-balance="ready"]').click({ timeout: 20_000 });
    await page.locator("#pf-sheet").getByRole("button", { name: tab, exact: true }).click();
    await dialog(page).waitFor({ timeout: 10_000 });
    await dialog(page).getByRole("tab", { name: tab, selected: true }).waitFor();
    // The drawer steps aside for the wallet and leaves focus there once its exit ends.
    await page.locator("#pf-sheet").waitFor({ state: "detached" });
    assert.ok(await dialog(page).evaluate((box) => box.contains(document.activeElement)), "focus stays in the wallet after the drawer goes");
    return;
  }
  await page.locator(".mp").first().click({ timeout: 20_000 });
  await page.locator("#wl-sheet").waitFor({ timeout: 10_000 });
  await page.locator("#wl-sheet .wl-acts").getByRole("button", { name: tab }).click();
  await flow(page).waitFor({ timeout: 10_000 });
}

/** Withdraw: search for `query`, then pick the first coin it lists. */
async function pick(page: Page, frame: Frame, query: string) {
  const root = panel(page, frame);
  await root.getByRole("searchbox", { name: "Search your coins" }).fill(query);
  await root.locator(".ws-cr").first().click();
  await root.locator("#ws-wd-amt").waitFor();
}

test("desktop: closing the wallet after a drawer hand-off returns focus to the balance pill", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await openWallet(home, "desktop", "Deposit");
  await home.page.keyboard.press("Escape");
  await dialog(home.page).waitFor({ state: "hidden" });
  // The drawer's Deposit button that opened the wallet is gone; focus lands on the pill that opened the drawer.
  await home.page.waitForFunction(() => document.activeElement?.matches("[data-header-balance]") ?? false, undefined, { timeout: 5_000 });
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Deposit shows the wallet's address and its QR, and Copy copies it`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Deposit");
    const root = panel(home.page, frame);
    await root.locator(".ws-av").waitFor({ timeout: 10_000 });
    assert.equal(await root.locator(".ws-av").getAttribute("title"), VIEWER.address);
    assert.equal(await root.getByRole("img", { name: "QR code of your Sui address" }).count(), 1);
    await root.getByRole("button", { name: "Copy your Sui address" }).click();
    await root.getByRole("button", { name: "Address copied" }).waitFor();
    assert.equal(await home.readClipboard(), VIEWER.address);
  });

  test(`${frame}: Withdraw finds a coin, fills the amount with Max and a preset, and checks the address`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await root.locator(".ws-cr").first().waitFor({ timeout: 10_000 });
    await pick(home.page, frame, "sui");
    const amount = root.locator("#ws-wd-amt");
    await root.getByRole("button", { name: "Max" }).click();
    assert.equal(await amount.inputValue(), "140.1");
    await root.getByRole("button", { name: "25%" }).click();
    assert.equal(await amount.inputValue(), "35.025");
    await amount.fill("2");
    const to = root.locator("#ws-wd-to");
    await to.fill("0x12");
    assert.match(await root.locator("#ws-wd-line").innerText(), /Use a 0x address/);
    await to.fill(home.wallet.address);
    assert.match(await root.locator("#ws-wd-line").innerText(), /your Blast wallet/);
    await to.fill(FRIEND);
    assert.match(await root.locator(".ws-go .k-btn.pri").innerText(), /Withdraw 2 SUI/);
    assert.match(await root.locator("#ws-wd-line").innerText(), /Send 2 SUI .* to 0x5c3e…9999\. Transfers can’t be reversed\./);
    await amount.fill("999");
    assert.match(await root.locator(".ws-go .k-btn.pri").innerText(), /Not enough SUI/);
  });

  test(`${frame}: Withdraw counts down three seconds and Undo sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator(".ws-go .k-btn.pri").click();
    assert.match(await root.locator(".ws-go .k-btn.pri").innerText(), /Sending in 3/);
    await root.getByRole("button", { name: "Undo" }).click();
    assert.match(await root.locator(".ws-go .k-btn.pri").innerText(), /Withdraw 2 SUI/);
    await new Promise((resolve) => setTimeout(resolve, 3500));
    assert.equal(home.wallet.requests().length, 0);
  });

  test(`${frame}: Withdraw holds the amount and address while it counts; leaving Withdraw sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator(".ws-go .k-btn.pri").click();
    assert.match(await root.locator(".ws-go .k-btn.pri").innerText(), /Sending in 3/);
    // Presses while it counts change nothing: not the amount, not the coin.
    for (const name of ["Max", "25%"]) await root.getByRole("button", { name, exact: true }).click({ force: true });
    await root.getByRole("button", { name: /Change coin$/ }).click({ force: true });
    assert.equal(await root.locator("#ws-wd-amt").inputValue(), "2", "the amount holds");
    assert.equal(await root.locator(".ws-cr").count(), 0, "the coin list stays shut");
    assert.equal(await root.locator("#ws-wd-amt").getAttribute("readonly"), "");
    assert.equal(await root.locator("#ws-wd-to").getAttribute("readonly"), "");
    for (const name of ["Max", "Paste"]) {
      assert.equal(await root.getByRole("button", { name, exact: true }).getAttribute("aria-disabled"), "true", `${name} holds while counting`);
    }
    assert.match(await root.locator(".ws-go .k-btn.pri").innerText(), /Sending in/, "still counting, so the checks above ran in time");
    if (frame === "desktop") {
      await dialog(home.page).getByRole("tab", { name: "Deposit" }).click();
      await dialog(home.page).getByRole("tab", { name: "Withdraw" }).click();
      assert.doesNotMatch(await root.locator(".ws-go .k-btn.pri").innerText(), /Sending in/);
    } else {
      await home.page.keyboard.press("Escape");
    }
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    assert.equal(home.wallet.requests().length, 0);
  });

  test(`${frame}: Withdraw search with no match says so`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await root.locator(".ws-cr").first().waitFor({ timeout: 10_000 });
    const height = await root.evaluate((el) => (el as HTMLElement).offsetHeight);
    await root.getByRole("searchbox", { name: "Search your coins" }).fill("zzzz");
    await root.getByText("No coin matches. Try the ticker.").waitFor();
    assert.equal(await root.locator(".ws-cr").count(), 0);
    assert.equal(await root.evaluate((el) => (el as HTMLElement).offsetHeight), height);
  });

  test(`${frame}: Withdraw resolves a name.sui`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill("pal.sui");
    await root.locator(".ws-res").filter({ hasText: /pal\.sui → 0x/ }).waitFor({ timeout: 10_000 });
  });

  test(`${frame}: Withdraw asks the wallet once, with the recipient and amount, then shows Sent`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator(".ws-go .k-btn.pri").click();
    const request = await home.wallet.next();
    assert.equal(home.wallet.requests().length, 1);
    const bytes = Buffer.from(request.bytes, "base64").toString("hex");
    assert.ok(bytes.includes(FRIEND.slice(2)), "the transaction pays the friend's address");
    assert.ok(bytes.includes((2_000_000_000n).toString(16).padStart(16, "0").match(/../g)!.reverse().join("")), "the transaction sends 2 SUI");
    await home.wallet.approve();
    await root.locator(".ws-stt").filter({ hasText: "Sent" }).waitFor({ timeout: 10_000 });
    assert.match(await root.locator(".ws-sts").innerText(), /2 SUI to 0x5c3e…9999/);
  });

  test(`${frame}: a rejected signature shows why and sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator(".ws-go .k-btn.pri").click();
    await home.wallet.next();
    await home.wallet.reject();
    await root.getByText("Withdrawal cancelled. Nothing was sent.").waitFor({ timeout: 10_000 });
    assert.equal(await root.locator(".ws-stt").count(), 0);
  });

  test(`${frame}: signed out, the wallet opener leads to sign-in`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: false });
    // Signed out, the phone header draws Sign in where the wallet pill goes; the desktop header has no balance
    // to open (the funds buttons sit in the portfolio drawer), so its opener is the header's Sign in.
    const opener = frame === "desktop"
      ? home.page.getByRole("button", { name: "Sign in", exact: true })
      : home.page.locator("header.bar").getByRole("button", { name: "Sign in" });
    await opener.click({ timeout: 20_000 });
    // The sign-in sheet with a Privy session, else the sign-in page: both head "Join Blast".
    await home.page.getByRole("heading", { name: "Join Blast" }).waitFor();
    assert.equal(await home.page.locator("#wal-sheet, #wl-sheet, #ws-sheet").filter({ visible: true }).count(), 0);
  });
}
