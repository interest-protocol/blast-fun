/**
 * The Home portfolio: the desktop dock's total, today's change and portfolio sheet (Main.dc.html `.pf-*`), and the
 * phone wallet sheet's money (Mobile.dc.html `.wl-*`), against the stub's portfolio (MOON, SNOW and AUG with what
 * they cost, 140.1 SUI, 25 USDC, valued at the board's prices) and its trade routes. The stub wallet records each
 * signing request; nothing reaches a chain.
 *
 * The portfolio module (`social/app-home/portfolio`, `usePortfolio`) reads the full portfolio when the sheet
 * opens, prices it live and sells in place; DesktopHome and PhoneHome mount it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page, Request } from "playwright-core";

import { COINS, openHome, stub, waitForToast } from "../lib/home.ts";

const totalButton = (page: Page) => page.locator("#pf-b");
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
  assert.match(await total.locator(".pf-v").innerText(), /^\$[\d,]+\.\d\d$/);

  await total.click();
  await sheet(home.page).waitFor();
  assert.equal(await home.page.getByRole("heading", { name: "Portfolio" }).count(), 1);
  await home.page.keyboard.press("Escape");
  await sheet(home.page).waitFor({ state: "hidden" });

  await home.page.keyboard.press("p");
  await sheet(home.page).waitFor();
});

test("desktop: no coins yet shows the empty line", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await stub.portfolioEmpty(true);
  await home.page.reload({ waitUntil: "domcontentloaded" });
  await openSheet(home.page);
  await home.page.locator("#pf-sheet .pf-list").getByText("No coins yet. Your first buy lands here.").waitFor({ timeout: 10_000 });
});

test("desktop: signed out, the dock has no portfolio and P opens nothing", async (t) => {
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
  assert.equal(await home.page.locator("#pf-sheet .pf-n").innerText(), "3 coins");
});

test("desktop: tapping a holding opens its coin page", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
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
  assert.match((await total.getAttribute("aria-label")) ?? "", /today/);
});

test("desktop: each sell preset fills the money line and the button", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await openSheet(home.page);
  const row = holding(home.page, "AUG");
  await row.getByRole("button", { name: "Sell August" }).click({ timeout: 10_000 });
  for (const pct of [25, 50, 75, 100]) {
    await row.getByRole("radio", { name: `${pct}%` }).click();
    const line = await row.locator(".pf-line").innerText();
    const money = new RegExp(`^You sell ${pct}% of your AUG for about (\\$[\\d,.]+) in SUI\\. Price can move 1% before it lands\\.$`).exec(line);
    assert.ok(money, `the ${pct}% line: ${line}`);
    assert.equal(await row.locator(".pf-go").innerText(), `Sell ${money[1]}`);
  }
  await noOtherDialog(home.page);
});

test("desktop: Sell $X sends one signing request for that coin and amount, goes busy, then toasts", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const quotes = await watch(home.page, /\/api\/social\/trades\/quote$/);
  await openSheet(home.page);
  const row = holding(home.page, "AUG");
  await row.getByRole("button", { name: "Sell August" }).click({ timeout: 10_000 });
  await row.getByRole("radio", { name: "50%" }).click();
  await row.locator(".pf-go").click();
  await row.locator(".pf-go").getByText("Selling").waitFor();
  await assertEventually(() => quotes.length > 0, "the sale's quote");
  const body = quotes[0]!.postDataJSON() as { in_coin: string; amount_in: string; side: string };
  assert.equal(body.side, "sell");
  assert.equal(body.in_coin, COINS.AUG!.coinType);
  assert.equal(body.amount_in, String(150_000n * 10n ** 9n), "half of the 300,000 AUG held, in atoms");
  await home.wallet.next(15_000);
  await home.wallet.approve();
  // A graduated coin sells on the swap, whose own toast names the fill ("Traded 150K AUG for 11.2 SUI").
  await waitForToast(home.page, /Traded\s*[\d,.]+[KMB]?\s*AUG\s*for|Sold AUG|Selling AUG|Sent/, 15_000);
  assert.equal(home.wallet.requests().filter((r) => r.kind !== "signPersonalMessage").length, 1, "exactly one signing request");
  assert.equal((await stub.trades()).filter((each) => each.kind === "execute").length, 1);
});

test("desktop: 50% twice sells half of what is left, and a refused sale between keeps that cut", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const quotes = await watch(home.page, /\/api\/social\/trades\/quote$/);
  await openSheet(home.page);
  const row = holding(home.page, "AUG");
  const go = row.locator(".pf-go");
  /** One 50% sale: the amount its first quote asked for. */
  const sellHalf = async (approve: boolean) => {
    const start = quotes.length;
    // A refused sale leaves Sell open on its line; a landed one closes it.
    if ((await go.count()) === 0) {
      await row.getByRole("button", { name: "Sell August" }).click({ timeout: 10_000 });
      await row.getByRole("radio", { name: "50%" }).click();
    }
    await go.click();
    await assertEventually(() => quotes.length > start, "the sale's quote");
    const asked = (quotes[start]!.postDataJSON() as { amount_in: string }).amount_in;
    await home.wallet.next(15_000);
    if (approve) {
      await home.wallet.approve();
      await assertEventually(async () => (await go.count()) === 0, "the landed sale closes Sell", 15_000);
    } else {
      await home.wallet.reject();
      await assertEventually(async () => /^Sell \$/.test(await go.innerText()), "Go is back after the refusal");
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
  await row.getByRole("radio", { name: "25%" }).click();
  await row.locator(".pf-go").click();
  await home.wallet.next(15_000);
  await home.wallet.reject();
  // The kit toast is a sonner custom toast (no data-type): its error tone is the alert glyph.
  await waitForToast(home.page, /didn.t confirm it/i);
  await home.page.locator("[data-sonner-toast] .k-toast .err").first().waitFor({ timeout: 2_000 });
  assert.equal((await stub.trades()).filter((each) => each.kind === "execute").length, 0);
  await row.waitFor();
  // The failed sale keeps its line and Go, and Go tries again.
  await assertEventually(async () => /^Sell \$/.test(await row.locator(".pf-go").innerText()), "Go is back");
  assert.match(await row.locator(".pf-line").innerText(), /^You sell 25% of your AUG/);
  await row.locator(".pf-go").click();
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
  await home.wallet.next(15_000);
  assert.equal(home.wallet.requests().filter((r) => r.kind !== "signPersonalMessage").length, 1, "exactly one signing request");
});

test("phone: the wallet sheet shows the total with cents, today, SUI and USDC", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.page.locator("header .mp").click({ timeout: 20_000 });
  const wallet = home.page.locator("#wl-sheet");
  await wallet.locator(".wl-tot").waitFor();
  assert.match(await wallet.locator(".wl-v").innerText(), /^\$[\d,]+\.\d\d$/);
  assert.deepEqual(await wallet.locator(".wl-sym").allInnerTexts(), ["SUI", "USDC"]);
});

test("phone: the wallet total moves on a stub tick", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.page.locator("header .mp").click({ timeout: 20_000 });
  const value = home.page.locator("#wl-sheet .wl-v");
  await value.waitFor();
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
