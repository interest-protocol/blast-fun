/**
 * An open trade form keeps its estimate on the curve as it is now. Another trader's buy moves the price, and the least
 * the reader gets moves with it, with no reload and nothing pressed.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Locator } from "playwright-core";

import { COINS, CURVE_COIN, eventually, leastOut, openHome, readLeastOut, stub, waitForPress } from "../lib/home.ts";
import { FIXTURE_DEPLOYMENT } from "../stub/coin-fixtures.ts";

const coinPath = `/coin/${encodeURIComponent(COINS[CURVE_COIN]!.coinType)}`;

type Home = Awaited<ReturnType<typeof openHome>>;

/** Someone else buys: the curve moves on chain, then the live socket says so. */
async function someoneBuys(sui: number) {
  await stub.advanceCurve(CURVE_COIN, BigInt(sui) * 1_000_000_000n);
  await stub.emitTrade({ symbol: CURVE_COIN, side: "buy", sui });
}

async function followsTheCurve(home: Home, form: Locator) {
  await leastOut(form, CURVE_COIN).waitFor({ timeout: 30_000 });
  const navigations = await home.page.evaluate(() => performance.getEntriesByType("navigation").length + ":" + performance.timeOrigin);
  let shown = await readLeastOut(form, CURVE_COIN);
  for (const sui of [250, 400]) {
    const before = shown;
    await someoneBuys(sui);
    await eventually(async () => Number(shown = await readLeastOut(form, CURVE_COIN)) < Number(before), `a ${sui} SUI buy by someone else lowers the least you get`);
  }
  assert.equal(await home.page.evaluate(() => performance.getEntriesByType("navigation").length + ":" + performance.timeOrigin), navigations, "the page was never loaded again");
  assert.equal(home.wallet.requests().length, 0, "nothing was asked of the wallet");
}

async function coinPageTicket(t: TestContext, frame: "desktop" | "phone") {
  const home = await openHome(t, { frame, signedIn: true, path: coinPath, reducedMotion: true });
  if (frame === "phone") await home.page.locator("[data-coin-trade-dock]").getByRole("button", { name: "Buy", exact: true }).tap({ timeout: 60_000 });
  const form = frame === "phone" ? home.page.getByRole("dialog").last() : home.page.locator('section[aria-label="Trade"]');
  const amount = form.getByRole("textbox").first();
  await amount.waitFor({ timeout: 60_000 });
  await amount.fill("2");
  // On a phone the least you get stands with the fees, behind their total.
  if (frame === "phone") await form.getByRole("button", { name: /^Fees/ }).tap({ timeout: 30_000 });
  return { home, form };
}

/** The Swap dialog on a coin still on its curve: the coin is picked as the one received. */
test("desktop: the Swap dialog's estimate follows other people's trades", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  const { page } = home;
  await home.row(CURVE_COIN).waitFor();
  await waitForPress(page);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /^Swap/ }).click();
  const dialog = page.getByRole("dialog").filter({ visible: true }).first();
  await dialog.getByRole("button", { name: /^Select coin/ }).click({ timeout: 30_000 });
  await dialog.getByRole("textbox", { name: "Search coins" }).fill(CURVE_COIN);
  await dialog.getByRole("region", { name: "Results" }).getByRole("button", { name: new RegExp(`^${CURVE_COIN}, `) }).click();
  await dialog.getByRole("heading", { name: `Buy ${CURVE_COIN}` }).waitFor();
  await dialog.getByRole("textbox", { name: "You pay", exact: true }).fill("2");
  await followsTheCurve(home, dialog);
});

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: the coin page's estimate follows other people's trades`, async (t) => {
    const { home, form } = await coinPageTicket(t, frame);
    await followsTheCurve(home, form);
  });
}

test("desktop: the coin page's estimate moves with the trade itself, then asks the node", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true, reducedMotion: true });
  // The stub's live line names another deployment than its coin page expects, and the page drops what a stranger sends.
  await home.page.routeWebSocket(/\/v1\/socket/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => socket.send(typeof message === "string" ? message.replaceAll("a".repeat(64), FIXTURE_DEPLOYMENT) : message));
  });
  await home.page.goto(coinPath);
  const form = home.page.locator('section[aria-label="Trade"]');
  await form.getByRole("textbox").first().fill("2", { timeout: 60_000 });
  await leastOut(form, CURVE_COIN).waitFor({ timeout: 30_000 });
  // The reads that follow the amount are over: what moves the number now is the trade.
  await home.page.waitForTimeout(4_000);
  const before = await readLeastOut(form, CURVE_COIN);
  await stub.emitCurveTrade(CURVE_COIN, 250_000_000_000n);
  await eventually(async () => Number(await readLeastOut(form, CURVE_COIN)) < Number(before), "the trade's own message lowers the least you get");
  await eventually(async () => await readLeastOut(form, CURVE_COIN) === before, "the node, which never had that trade, is asked and believed");
  assert.equal(home.wallet.requests().length, 0, "nothing was asked of the wallet");
});
