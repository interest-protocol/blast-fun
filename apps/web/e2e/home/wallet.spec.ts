/**
 * The Home wallet: the desktop dialog (`#wal-sheet`: Deposit, Withdraw, Bridge) and the phone wallet sheet
 * (`#wl-sheet`) with its flow sheet (`#ws-sheet`), against the stub's wallet (140.1 SUI, 25 USDC, MOON, SNOW, AUG).
 * The stub wallet records each signing request; nothing reaches a chain.
 *
 * Tests marked `todo` run and report but do not fail the suite. Each names the step that stops it today:
 * - MOUNT: the screens do not mount `WalletHost` yet (DesktopHome still runs the V1 `openDeposit` sheets, the
 *   phone pill opens the portfolio page). The wallet module (`social/app-home/wallet`) is ready to mount.
 * - FULLNODE: a withdrawal is built against the Sui fullnode before it is signed, and a name.sui is looked up
 *   there; the harness serves no fullnode, so those requests would leave loopback.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import { openHome, VIEWER, type Frame, type Home } from "../lib/home.ts";

const MOUNT = "the screens do not mount WalletHost yet (screen owners; notes/wallet.md)";
const FULLNODE = "the withdrawal is built and name.sui resolved on the Sui fullnode, which the harness does not serve";
const FRIEND = `0x${"5c3e9a2c7e0b3d".padEnd(64, "9")}`;

const dialog = (page: Page) => page.locator("#wal-sheet");
const flow = (page: Page) => page.locator("#ws-sheet");
const panel = (page: Page, frame: Frame) => (frame === "desktop" ? dialog(page) : flow(page));

/** Opens the wallet on `tab` as a person does: the dock's funds buttons, or the phone pill then the action. */
async function openWallet(home: Home, frame: Frame, tab: "Deposit" | "Withdraw" | "Bridge") {
  const { page } = home;
  if (frame === "desktop") {
    await page.getByRole("group", { name: "Move funds" }).getByRole("button", { name: new RegExp(`^${tab}`) }).click({ timeout: 20_000 });
    await dialog(page).waitFor({ timeout: 10_000 });
    if (tab !== "Deposit") await dialog(page).getByRole("tab", { name: tab }).click();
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

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Deposit shows the wallet's address and its QR, and Copy copies it`, { todo: MOUNT }, async (t: TestContext) => {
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

  test(`${frame}: Withdraw finds a coin, fills the amount with Max and a preset, and checks the address`, { todo: MOUNT }, async (t: TestContext) => {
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

  test(`${frame}: Withdraw counts down three seconds and Undo sends nothing`, { todo: MOUNT }, async (t: TestContext) => {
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

  test(`${frame}: Withdraw search with no match says so`, { todo: MOUNT }, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await root.locator(".ws-cr").first().waitFor({ timeout: 10_000 });
    await root.getByRole("searchbox", { name: "Search your coins" }).fill("zzzz");
    await root.getByText("No coin matches. Try the ticker.").waitFor();
    assert.equal(await root.locator(".ws-cr").count(), 0);
  });

  test(`${frame}: Withdraw resolves a name.sui`, { todo: FULLNODE }, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill("pal.sui");
    await root.locator(".ws-res").filter({ hasText: /pal\.sui → 0x/ }).waitFor({ timeout: 10_000 });
  });

  test(`${frame}: Withdraw asks the wallet once, with the recipient and amount, then shows Sent`, { todo: FULLNODE }, async (t: TestContext) => {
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

  test(`${frame}: a rejected signature shows why and sends nothing`, { todo: FULLNODE }, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator(".ws-go .k-btn.pri").click();
    await home.wallet.next();
    await home.wallet.reject();
    await root.locator('#ws-wd-line[data-err="true"]').waitFor({ timeout: 10_000 });
    assert.equal(await root.locator(".ws-stt").count(), 0);
  });

  test(`${frame}: signed out, the wallet opener leads to sign-in`, { todo: MOUNT }, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: false });
    const opener = frame === "desktop"
      ? home.page.getByRole("group", { name: "Move funds" }).getByRole("button").first()
      : home.page.locator(".mp").first();
    await opener.click({ timeout: 20_000 });
    await home.page.waitForTimeout(800);
    assert.equal(await home.page.locator("#wal-sheet, #wl-sheet, #ws-sheet").filter({ visible: true }).count(), 0);
    const signIn = home.page.getByRole("dialog", { name: /sign in/i }).or(home.page.locator("[data-sign-in]"));
    assert.ok((await signIn.count()) > 0 || /sign-?in/.test(home.page.url()), "sign-in opened");
  });
}
