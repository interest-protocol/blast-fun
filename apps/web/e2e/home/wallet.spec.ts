/**
 * The Home wallet: the desktop portfolio drawer's money pages (`#pf-sheet`: Deposit, Withdraw, Bridge) and the phone wallet sheet
 * (`#wl-sheet`) with its flow sheet (`#ws-sheet`), against the stub's wallet (140.1 SUI, 25 USDC, MOON, SNOW, AUG).
 * The stub wallet records each signing request; nothing reaches a chain.
 * A withdrawal builds against the stub's Sui node (`stub/fullnode.ts`), which also resolves pal.sui.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Page } from "playwright-core";

import { eventually, FRAMES, openHome, VIEWER, type Frame, type Home } from "../lib/home.ts";

const FRIEND = `0x${"5c3e9a2c7e0b3d".padEnd(64, "9")}`;

const drawer = (page: Page) => page.locator("#pf-sheet");
const flow = (page: Page) => page.locator("#ws-sheet");
const panel = (page: Page, frame: Frame) => (frame === "desktop" ? drawer(page) : flow(page));

/** Opens the requested page in the desktop portfolio drawer, or the phone wallet pill's flow sheet. */
async function openWallet(home: Home, frame: Frame, tab: "Deposit" | "Withdraw" | "Bridge") {
  const { page } = home;
  if (frame === "desktop") {
    await page.locator('[data-header-balance="ready"]').click({ timeout: 20_000 });
    await drawer(page).getByRole("button", { name: tab, exact: true }).click();
    // The page opens inside the drawer, with focus on its picked tab.
    const picked = drawer(page).getByRole("tab", { name: tab, selected: true });
    await picked.waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.activeElement?.matches('#pf-sheet [role="tab"][aria-selected="true"]') ?? false, undefined, { timeout: 5_000 });
    assert.equal(await page.locator("#wal-sheet").count(), 0, "no second wallet dialog");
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
  // The list narrows a moment after the typing: the row pressed is the coin asked for.
  await root.locator(".ws-cr", { hasText: query }).first().click();
  await root.locator("#ws-wd-amt").waitFor();
}

/** Enough time to observe the closing drawer without racing its CSS transition. */
async function slowDrawerExit(page: Page, duration: string) {
  await page.route("**/__e2e/drawer-exit.css", (route) => route.fulfill({
    contentType: "text/css",
    body: `#pf-sheet[data-ending-style] { transition-duration: ${duration}; }`,
  }));
  await page.addStyleTag({ url: "/__e2e/drawer-exit.css" });
}

/** Freeze only after filling the form, before the three-second window starts. */
async function pauseBeforeCountdown(page: Page) {
  const now = Date.now();
  await page.clock.install({ time: new Date(now - 60_000) });
  await page.clock.pauseAt(new Date(now));
}

test("desktop: a drawer page's back arrow returns to your coins and to the button that opened it; Esc closes the drawer", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await openWallet(home, "desktop", "Withdraw");
  // Switching pages keeps the drawer open; back still returns to the button that opened the first page.
  await drawer(page).getByRole("tab", { name: "Bridge" }).click();
  await drawer(page).getByRole("tab", { name: "Bridge", selected: true }).waitFor();
  await drawer(page).getByRole("button", { name: "Back to your coins" }).click();
  await drawer(page).getByRole("list", { name: "Your coins" }).waitFor();
  await page.waitForFunction(() => document.activeElement?.matches('#pf-sheet [data-pf-io="withdraw"]') ?? false, undefined, { timeout: 5_000 });
  await drawer(page).getByRole("button", { name: "Deposit", exact: true }).click();
  await drawer(page).getByRole("tab", { name: "Deposit", selected: true }).waitFor();
  await page.keyboard.press("Escape");
  await drawer(page).waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.matches("[data-header-balance]") ?? false, undefined, { timeout: 5_000 });
  // Reopened, the drawer shows your coins again, not the last page.
  await page.locator('[data-header-balance="ready"]').click();
  await drawer(page).getByRole("list", { name: "Your coins" }).waitFor();
});

test("desktop: Escape cancels a withdrawal before the drawer finishes closing", async (t) => {
  const home = await openHome(t, { frame: "desktop", transactionDelay: true, signedIn: true });
  const { page } = home;
  await openWallet(home, "desktop", "Withdraw");
  const root = drawer(page);
  await pick(page, "desktop", "sui");
  await root.locator("#ws-wd-amt").fill("2");
  await root.locator("#ws-wd-to").fill(FRIEND);
  // Keep the exit visible even after the Undo window would have expired, on a slow machine too.
  await slowDrawerExit(page, "60s");
  await pauseBeforeCountdown(page);
  const submit = root.locator("#ws-wd-go");
  await submit.dispatchEvent("click");
  assert.match(await submit.innerText(), /Sending in 3/);
  await page.clock.runFor(2_990);
  assert.match(await submit.innerText(), /Sending in 1/);

  await page.keyboard.press("Escape");
  assert.equal(await root.getAttribute("data-closed"), "");
  await page.clock.runFor(20);
  assert.equal(await root.count(), 1, "the drawer is still animating");
  assert.match(await submit.innerText(), /Withdraw 2 SUI/);
  await page.clock.runFor(5_000);
  assert.equal(home.wallet.requests().length, 0);
});

test("desktop: a withdrawal the wallet approves after the drawer is closed sends nothing, and says so", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await openWallet(home, "desktop", "Withdraw");
  const root = drawer(page);
  await pick(page, "desktop", "sui");
  await root.locator("#ws-wd-amt").fill("2");
  await root.locator("#ws-wd-to").fill(FRIEND);
  await slowDrawerExit(page, "30s");
  await root.locator("#ws-wd-go").click();
  await home.wallet.next().catch(async (error: Error) => { throw new Error(`${error.message}\nThe drawer says: ${await root.innerText()}`); });
  await page.keyboard.press("Escape");
  assert.equal(await root.getAttribute("data-closed"), "");

  await page.locator("[data-sonner-toast]").getByText("Withdrawal cancelled").waitFor();
  assert.equal(await root.count(), 1, "the answer comes while the drawer is still animating");
  await home.wallet.approve();
  await page.clock.runFor(5_000);
  assert.equal(await page.locator("[data-sonner-toast]").filter({ hasText: "Sent 2 SUI" }).count(), 0);
});

test("desktop: a second tab does not send a withdrawal beside the first one, and can send it once that tab is closed", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const second = { ...home, page: await home.page.context().newPage() };
  await second.page.goto(home.page.url(), { waitUntil: "domcontentloaded" });
  for (const tab of [home, second]) {
    await openWallet(tab, "desktop", "Withdraw");
    await pick(tab.page, "desktop", "sui");
    await drawer(tab.page).locator("#ws-wd-amt").fill("2");
    await drawer(tab.page).locator("#ws-wd-to").fill(FRIEND);
  }
  await drawer(home.page).locator("#ws-wd-go").click();
  await home.wallet.next();
  const root = drawer(second.page);
  await root.locator("#ws-wd-go").click();
  await root.getByText("Your earlier withdrawal is still being sent, so nothing new was sent.").waitFor();
  assert.equal(home.wallet.requests().length, 1);

  await home.page.close();
  await home.wallet.reject();
  // The browser lets go of the closed tab's lock a moment later.
  const held = () => second.page.evaluate(async () => (await navigator.locks.query()).held?.some(({ name }) => name?.startsWith("blast:pending-withdrawal:")));
  await eventually(async () => !await held(), "the lock is let go");
  // The button leaves a press alone that comes so soon after the last one: it takes that for a double tap.
  await eventually(async () => {
    await root.locator("#ws-wd-go").click({ force: true });
    return home.wallet.requests().length > 1;
  }, "the wallet is asked from the second tab");
  await home.wallet.approve();
  await root.locator(".ws-stt").filter({ hasText: "Sent" }).waitFor();
});

test("desktop: a tab that closes before it hears that a withdrawal went through leaves the next one only a look at it", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const second = { ...home, page: await home.page.context().newPage() };
  await second.page.goto(home.page.url(), { waitUntil: "domcontentloaded" });
  for (const tab of [home, second]) {
    await openWallet(tab, "desktop", "Withdraw");
    await pick(tab.page, "desktop", "sui");
    await drawer(tab.page).locator("#ws-wd-amt").fill("3");
    await drawer(tab.page).locator("#ws-wd-to").fill(FRIEND);
  }
  const sent = Promise.withResolvers<void>();
  // Blast sends it, and its answer never reaches the page.
  await home.page.route("**/api/presale/sponsor/*/execute", async (route) => {
    await route.fetch();
    sent.resolve();
  });
  await drawer(home.page).locator("#ws-wd-go").click();
  await home.wallet.next();
  await home.wallet.approve();
  await sent.promise;
  await home.page.close();

  const root = drawer(second.page);
  await root.locator("#ws-wd-go").click();
  await root.getByText("Your earlier withdrawal of 3 SUI went through, and nothing new was sent.").waitFor();
  assert.equal(home.wallet.requests().length, 1, "asked after, not sent again");
});

test("desktop: resizing while the wallet asks cancels the withdrawal, says so, and resets the drawer", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await openWallet(home, "desktop", "Withdraw");
  const root = drawer(page);
  await pick(page, "desktop", "sui");
  await root.locator("#ws-wd-amt").fill("2");
  await root.locator("#ws-wd-to").fill(FRIEND);
  await root.locator("#ws-wd-go").click();
  await home.wallet.next();

  await page.setViewportSize(FRAMES.phone);
  await root.waitFor({ state: "detached" });
  const opener = page.locator("[data-phone-home] header button.mp");
  await opener.waitFor();
  assert.equal(await opener.getAttribute("aria-expanded"), "false");
  await opener.click();
  const sheet = page.locator("#wl-sheet");
  const firstAction = sheet.getByRole("button", { name: "Deposit", exact: true });
  await firstAction.and(page.locator(":focus")).waitFor();
  await page.locator("[data-sonner-toast]").getByText("Withdrawal cancelled").waitFor();
  await home.wallet.approve();
  assert.equal(await opener.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await opener.and(page.locator(":focus")).waitFor();
  assert.equal(await opener.getAttribute("aria-expanded"), "false");

  await page.setViewportSize(FRAMES.desktop);
  await page.locator('[data-header-balance="ready"]').click({ timeout: 20_000 });
  await root.getByRole("list", { name: "Your coins" }).waitFor();
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: Deposit shows the wallet's address and its QR, and Copy copies it`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Deposit");
    const root = panel(home.page, frame);
    // Until the address is read, its place holds a skeleton of the same length.
    await root.locator(".ws-av").filter({ hasText: VIEWER.address }).waitFor({ timeout: 10_000 });
    assert.equal(await root.locator(".ws-av").textContent(), VIEWER.address);
    assert.equal(await root.getByRole("img", { name: "QR code of your Sui address" }).count(), 1);
    await root.getByRole("button", { name: "Copy address" }).click();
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
    assert.equal(await root.locator("#ws-wd-go").innerText(), "Use a 0x address or name.sui");
    await to.fill(home.wallet.address);
    assert.equal(await root.locator("#ws-wd-go").innerText(), "That is your own address");
    await to.fill(FRIEND);
    assert.match(await root.locator("#ws-wd-go").innerText(), /Withdraw 2 SUI/);
    const line = await root.locator("#ws-wd-line").innerText();
    assert.match(line, /^Send 2 SUI .* to\n0x[0-9a-f]{64}\nTransfers can’t be reversed\.$/);
    assert.ok(line.includes(FRIEND), "the whole address stands beside the button");
    await amount.fill("999");
    assert.equal(await root.locator("#ws-wd-go").innerText(), "Not enough SUI");
    await root.locator("#ws-wd-go").click();
    await amount.and(home.page.locator(":focus")).waitFor();
  });

  test(`${frame}: Withdraw counts down three seconds and Undo sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, transactionDelay: true, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator("#ws-wd-go").click();
    assert.match(await root.locator("#ws-wd-go").innerText(), /Sending in 3/);
    await root.getByRole("button", { name: "Undo" }).click();
    assert.match(await root.locator("#ws-wd-go").innerText(), /Withdraw 2 SUI/);
    await new Promise((resolve) => setTimeout(resolve, 3500));
    assert.equal(home.wallet.requests().length, 0);
  });

  test(`${frame}: Withdraw holds the amount and address while it counts; leaving Withdraw sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, transactionDelay: true, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await pauseBeforeCountdown(home.page);
    await root.locator("#ws-wd-go").dispatchEvent("click");
    assert.match(await root.locator("#ws-wd-go").innerText(), /Sending in 3/);
    // Presses while it counts change nothing: not the amount, not the coin.
    for (const name of ["Max", "25%"]) await root.getByRole("button", { name, exact: true }).click({ force: true });
    await root.getByRole("button", { name: /Change coin$/ }).click({ force: true });
    assert.equal(await root.locator("#ws-wd-amt").inputValue(), "2", "the amount holds");
    assert.equal(await root.locator(".ws-cr").count(), 0, "the coin list stays shut");
    assert.equal(await root.locator("#ws-wd-amt").getAttribute("readonly"), "");
    assert.equal(await root.locator("#ws-wd-to").getAttribute("readonly"), "");
    assert.equal(await root.getByRole("button", { name: "Max", exact: true }).getAttribute("aria-disabled"), "true");
    assert.equal(await root.getByRole("button", { name: "Paste" }).count(), 0, "a filled recipient cannot be replaced by Paste");
    assert.match(await root.locator("#ws-wd-go").innerText(), /Sending in/, "still counting, so the checks above ran in time");
    if (frame === "desktop") {
      await drawer(home.page).getByRole("tab", { name: "Deposit" }).click();
      await drawer(home.page).getByRole("tab", { name: "Withdraw" }).click();
      assert.doesNotMatch(await root.locator("#ws-wd-go").innerText(), /Sending in/);
    } else {
      await home.page.keyboard.press("Escape");
    }
    await home.page.clock.runFor(3_500);
    await home.page.clock.resume();
    assert.equal(home.wallet.requests().length, 0);
  });

  test(`${frame}: Withdraw search with no match clears back to wallet coins`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true, reducedMotion: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await root.locator(".ws-cr").first().waitFor({ timeout: 10_000 });
    const height = await root.evaluate((el) => (el as HTMLElement).offsetHeight);
    await root.getByRole("searchbox", { name: "Search your coins" }).fill("zzzz");
    await root.getByText("No coin matches. Try the ticker.").waitFor();
    assert.equal(await root.locator(".ws-cr").count(), 0);
    await root.getByRole("button", { name: "Clear search" }).click();
    await root.locator(".ws-cr").first().waitFor();
    assert.equal(await root.evaluate((el) => (el as HTMLElement).offsetHeight), height);
  });

  test(`${frame}: Withdraw resolves a name.sui`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill("pal.sui");
    await root.locator("#ws-wd-line").filter({ hasText: /to pal\.sui\s*0x[0-9a-f]{64}/ }).waitFor({ timeout: 10_000 });
  });

  test(`${frame}: Withdraw asks the wallet once, with the recipient and amount, then shows Sent`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator("#ws-wd-go").click();
    assert.equal(await root.locator("#ws-wd-go").getAttribute("aria-busy"), "true");
    assert.equal(await root.getByRole("button", { name: "Undo" }).count(), 0);
    const request = await home.wallet.next();
    assert.equal(home.wallet.requests().length, 1);
    const bytes = Buffer.from(request.bytes, "base64").toString("hex");
    assert.ok(bytes.includes(FRIEND.slice(2)), "the transaction pays the friend's address");
    assert.ok(bytes.includes((2_000_000_000n).toString(16).padStart(16, "0").match(/../g)!.reverse().join("")), "the transaction sends 2 SUI");
    await home.wallet.approve();
    await root.locator(".ws-stt").filter({ hasText: "Sent" }).waitFor({ timeout: 10_000 });
    assert.match(await root.locator(".ws-sts").innerText(), /2 SUI to 0x5c3e…9999/);
  });

  test(`${frame}: Withdraw names every digit it sends, and a wallet that approves after it is closed sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    const { page } = home;
    await openWallet(home, frame, "Withdraw");
    await pick(page, frame, "sui");
    const root = panel(page, frame);
    await root.locator("#ws-wd-amt").fill("1.0004");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator("#ws-wd-go").filter({ hasText: "Withdraw 1.0004 SUI" }).click();
    const request = await home.wallet.next();
    const sends: string[] = [];
    page.on("request", (sent) => { if (sent.url().endsWith("/execute")) sends.push(sent.url()); });
    const atoms = (1_000_400_000n).toString(16).padStart(16, "0").match(/../g)!.reverse().join("");
    assert.ok(Buffer.from(request.bytes, "base64").toString("hex").includes(atoms), "what the wallet is asked to sign");
    await page.keyboard.press("Escape");
    // The message first: it goes by itself after a few seconds.
    await page.locator("[data-sonner-toast]").getByText("Withdrawal cancelled").waitFor();
    await root.waitFor({ state: "detached" });
    await home.wallet.approve();
    await page.evaluate(async () => { for (let count = 0; count < 10; count += 1) await new Promise(requestAnimationFrame); });
    assert.deepEqual(sends, []);
  });

  test(`${frame}: a rejected signature shows why and sends nothing`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: true });
    await openWallet(home, frame, "Withdraw");
    const root = panel(home.page, frame);
    await pick(home.page, frame, "sui");
    await root.locator("#ws-wd-amt").fill("2");
    await root.locator("#ws-wd-to").fill(FRIEND);
    await root.locator("#ws-wd-go").click();
    await home.wallet.next();
    await home.wallet.reject();
    await root.getByText("Withdrawal cancelled. Nothing was sent.").waitFor({ timeout: 10_000 });
    assert.equal(await root.locator(".ws-stt").count(), 0);
  });

  test(`${frame}: signed out, the wallet opener leads to sign-in`, async (t: TestContext) => {
    const home = await openHome(t, { frame, signedIn: false });
    // Signed out, the phone header draws Sign in where the wallet pill goes; the desktop header has no balance
    // to open (the money pages sit in the portfolio drawer), so its opener is the header's Sign in.
    const opener = frame === "desktop"
      ? home.page.getByRole("link", { name: "Sign in", exact: true })
      : home.page.locator("header.bar").getByRole("button", { name: "Sign in" });
    await opener.click({ timeout: 20_000 });
    // The sign-in sheet with a Privy session, else the sign-in page: both head "Join Blast".
    await home.page.getByRole("heading", { name: "Join Blast" }).waitFor();
    assert.equal(await home.page.locator("#pf-sheet, #wal-sheet, #wl-sheet, #ws-sheet").filter({ visible: true }).count(), 0);
  });
}
