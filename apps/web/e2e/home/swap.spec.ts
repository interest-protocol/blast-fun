/**
 * Swap on V2 Home. The phone board has no swap design, so the phone tab bar's Swap opens the existing swap
 * sheet (`run("openTrade")`). The desktop V2 Swap dialog (`social/app-home/swap`) opens from the dock, the
 * rail and key S; it trades a graduated coin (AUG) on the swap through the stub's trade routes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Page } from "playwright-core";

import { openHome, type Home } from "../lib/home.ts";
import { stub } from "../lib/stub.ts";

const swapTab = (page: import("playwright-core").Page) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Swap" });

test("phone: the tab bar's Swap opens the swap sheet on V2 Home", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.row("MOON").waitFor();
  await home.expectNoDialog();

  await swapTab(home.page).click();
  const sheet = home.page.getByRole("dialog").filter({ visible: true }).first();
  await sheet.waitFor({ timeout: 15_000 });
  assert.match(await sheet.innerText(), /SUI/, "the sheet opens on the plain SUI swap");
});

const SUI = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";
const dock = (page: Page) => page.locator("footer[aria-label='Portfolio and quick buy']");
const swapDialog = (page: Page) => page.getByRole("dialog").filter({ visible: true }).first();
const sameType = (a: string, b: string) => a.replace(/^0x0*/, "") === b.replace(/^0x0*/, "");

/**
 * STUB (ours): the swap's browser estimate asks the Cetus aggregator, which the loopback harness does not serve.
 * It answers "unavailable", and the dialog quotes from the backend as it does when the aggregator is down.
 */
async function aggregatorDown(home: Home): Promise<void> {
  await home.page.route((url) => url.hostname === "api-sui.cetus.zone", (route) => route.fulfill({ status: 503, body: "" }));
}

/** Opens Swap from the dock and picks `symbol` on the get side by searching for it. */
async function swapFor(home: Home, symbol: string): Promise<Page> {
  const { page } = home;
  await home.row(symbol).waitFor();
  await dock(page).getByRole("button", { name: /^Swap/ }).click();
  const dialog = swapDialog(page);
  await dialog.getByRole("heading", { name: "Swap" }).waitFor({ timeout: 15_000 });
  await dialog.getByRole("button", { name: /^Select coin/ }).click();
  await dialog.getByRole("heading", { name: "Get" }).waitFor();
  await dialog.getByRole("textbox", { name: "Search coins" }).fill(symbol);
  await dialog.getByRole("region", { name: "Results" }).getByRole("button", { name: new RegExp(`, ${symbol}, `) }).click();
  await dialog.getByRole("heading", { name: `Buy ${symbol}` }).waitFor();
  return page;
}

/** The money line once the quote is in: "Buy at least 212,266 AUG for 10 SUI." → 212266. */
async function quotedOut(home: Home, symbol: string): Promise<number> {
  const line = swapDialog(home.page).getByText(new RegExp(`at\\sleast\\s[\\d.,]+\\s${symbol}`));
  await line.waitFor({ timeout: 15_000 });
  const match = /at\sleast\s([\d.,]+)\s/.exec(await line.innerText());
  return Number(match![1]!.replace(/,/g, ""));
}

test("desktop: Swap opens from the dock, the rail and key S", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await aggregatorDown(home);
  await home.row("AUG").waitFor();
  const heading = () => swapDialog(page).getByRole("heading", { name: "Swap" });

  // The dialog animates out after Escape: wait for it to leave before checking nothing else is open.
  const closed = async () => {
    await page.keyboard.press("Escape");
    // By CSS: the role query skips the closing dialog (aria-hidden) while it is still drawn.
    await page.locator("[role=dialog]").filter({ visible: true }).first().waitFor({ state: "hidden" });
    await home.expectNoDialog();
  };
  await dock(page).getByRole("button", { name: /^Swap/ }).click();
  await heading().waitFor({ timeout: 15_000 });
  await closed();

  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Swap" }).click();
  await heading().waitFor();
  await closed();

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("s");
  await heading().waitFor();
  assert.deepEqual(home.wallet.requests(), [], "opening sends nothing");
});

test("desktop: each side picks from Recent, Yours, Trending and search", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home);
  const page = await swapFor(home, "AUG");
  const dialog = swapDialog(page);

  // The pay side: the held coins and the screen's trending coins; AUG, just picked, is Recent.
  await dialog.getByRole("button", { name: "Pay with SUI. Change coin" }).click();
  await dialog.getByRole("heading", { name: "Pay with" }).waitFor();
  const groups = await dialog.locator("section[aria-label]").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
  assert.deepEqual(groups, ["Recent", "Yours", "Trending"]);
  await dialog.getByRole("region", { name: "Recent" }).getByRole("button", { name: /, AUG, / }).waitFor();
  await dialog.getByRole("region", { name: "Yours" }).getByRole("button", { name: /^Sui, SUI, you hold / }).waitFor();
  assert.ok(await dialog.getByRole("region", { name: "Trending" }).getByRole("button").count() > 0, "Trending lists the screen's coins");

  // Search finds a coin by ticker; a word with no coin says so.
  await dialog.getByRole("textbox", { name: "Search coins" }).fill("zzzz");
  await dialog.getByText("Try a ticker or a name").waitFor();
  await dialog.getByRole("textbox", { name: "Search coins" }).fill("USDC");
  await dialog.getByRole("region", { name: "Results" }).getByRole("button", { name: /, USDC, / }).click();
  await dialog.getByRole("button", { name: "Pay with USDC. Change coin" }).waitFor();
  await dialog.getByRole("button", { name: /^Get AUG\. Change coin/ }).waitFor();
});

test("desktop: flip swaps the coins; the quote follows the amount", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home);
  const page = await swapFor(home, "AUG");
  const dialog = swapDialog(page);
  const ten = await quotedOut(home, "AUG");
  assert.ok(ten > 0, "10 SUI buys some AUG");

  await dialog.getByRole("textbox", { name: "You pay" }).fill("20");
  await page.waitForFunction(() => /for\s20\sSUI/.test(document.querySelector("[role=dialog]")?.textContent ?? ""), null, { timeout: 15_000 });
  const twenty = await quotedOut(home, "AUG");
  assert.ok(Math.abs(twenty / ten - 2) < 0.05, `20 SUI buys about twice 10 SUI (${twenty} vs ${ten})`);

  await dialog.getByRole("button", { name: "Flip pay and get" }).click();
  await dialog.getByRole("heading", { name: "Sell AUG" }).waitFor();
  await dialog.getByRole("button", { name: "Pay with AUG. Change coin" }).waitFor();
  await dialog.getByRole("button", { name: /^Get SUI\. Change coin/ }).waitFor();
});

test("desktop: the signing request carries the right coins and amount; success and reject", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await aggregatorDown(home);
  const aug = (await stub.state()).coins.find((coin) => coin.symbol === "AUG")!;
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

  // Reject: nothing is bought and the button comes back.
  await buy.click();
  await dialog.getByRole("button", { name: "Undo" }).waitFor({ timeout: 2_000 });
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
  assert.equal(home.wallet.requests().length, 2, "one signing request per press");

  const asked = [...quoted.values()].filter((each) => each.amount_in === "10000000000");
  assert.ok(asked.length > 0, "the quote asks for 10 SUI");
  for (const each of asked) {
    assert.ok(sameType(each.in_coin, SUI), "pays SUI");
    assert.ok(sameType(each.out_coin, aug.coinType), "gets AUG");
  }
  assert.ok(created.length >= 1 && created.every((each) => each.amount_in === "10000000000"), "the trade is for 10 SUI");
  const kinds = (await stub.trades()).filter((each) => each.symbol === "AUG").map((each) => each.kind);
  assert.ok(kinds.includes("create"), `the trade was built (${kinds.join(", ")})`);
});

test("desktop: signed out, Swap opens sign-in", async (t) => {
  const home = await openHome(t, { frame: "desktop" });
  await home.row("AUG").waitFor();
  await home.live();
  await dock(home.page).getByRole("button", { name: /^Swap/ }).click();
  // The sign-in sheet with a Privy session, else the sign-in page: both head "Join Blast".
  await home.page.getByRole("heading", { name: "Join Blast" }).waitFor();
  assert.deepEqual(home.wallet.requests(), []);
  assert.deepEqual(await stub.trades(), []);
});
