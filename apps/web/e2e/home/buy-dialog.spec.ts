/**
 * The desktop coin buy dialog is the Swap dialog opened with the coin on the get side (`openBuy(swap, coin)`),
 * from Shift+click or Shift+Enter on a lane row's ⚡ quick-buy pill. A coin on its bonding curve trades on its
 * curve (the controller quick buy drives); a graduated coin, or a presale coin with a pool, trades on the swap.
 *
 * Each case walks the same flow: open, the get line shows a quote, Buy skips the optional delay, the
 * wallet gets one signing request, approve shows Bought.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { amtExact } from "@blast/core/web/exact-amount.ts";

import { CURVE_COIN, openHome, PRESALE_COIN, stub } from "../lib/home.ts";

/** Opens the buy dialog for `symbol` from its ⚡ (Shift+click) and waits for a quote and an enabled Buy. */
async function openBuyDialog(t: TestContext, symbol: string, setup?: () => Promise<unknown>, transactionDelay = false) {
  const home = await openHome(t, { frame: "desktop", signedIn: true, transactionDelay });
  if (setup) {
    await setup();
    await home.page.reload({ waitUntil: "domcontentloaded" });
  }
  // STUB (ours): the swap's browser estimate asks the Cetus aggregator, which the loopback harness does not serve.
  // It answers "unavailable" here, and the dialog quotes from the backend as it does when the aggregator is down.
  let aggregator = 0;
  await home.page.route((url) => url.hostname === "api-sui.cetus.zone", (route) => {
    aggregator += 1;
    return route.fulfill({ status: 503, body: "" });
  });
  // A reload streams a non-interactive row before the hydrated wallet controls.
  await home.live({ scope: "home_lanes" });
  await home.row(symbol).waitFor();
  const bolt = home.buyButton(symbol);
  await bolt.and(home.page.locator(":not([data-wallet-pending])")).waitFor();
  // The bolt takes the pointer only while its row is hovered: put the pointer on the bolt's own spot first.
  await bolt.hover({ force: true });
  await bolt.click({ modifiers: ["Shift"] });

  const dialog = home.page.getByRole("dialog", { name: new RegExp(`Buy ${symbol}`) });
  await dialog.waitFor({ timeout: 15_000 });
  const buy = dialog.getByRole("button", { name: new RegExp(`^Buy ${symbol}`) });
  await home.page.waitForFunction(
    (el) => el instanceof HTMLButtonElement && !el.disabled,
    await buy.elementHandle(),
    { timeout: 15_000 },
  );
  // The get line shows a quote once the balance and the quote are both in.
  await dialog.getByText(new RegExp(`at\\sleast\\s[\\d.,]+[KMB]?\\s${symbol}`)).waitFor({ timeout: 15_000 });
  return { home, dialog, buy, aggregator: () => aggregator };
}

async function buyThroughDialog(t: TestContext, symbol: string, setup?: () => Promise<unknown>): Promise<void> {
  const { home, dialog, buy, aggregator } = await openBuyDialog(t, symbol, setup);
  const before = home.wallet.requests().length;
  await buy.click();
  assert.equal(await home.page.getByRole("dialog", { name: / in [123]s/ }).count(), 0);
  const request = await home.wallet.next(15_000);
  assert.equal(request.kind, "signTransaction");
  await home.wallet.approve();
  await dialog.getByRole("button", { name: /Bought/ }).waitFor({ timeout: 15_000 });
  assert.equal(home.wallet.requests().length - before, 1, "one signing request");
  process.stderr.write(`buy-dialog ${symbol}: aggregator ${aggregator()}, relayed ${JSON.stringify(home.net.relayed)}\n`);
}

test("desktop: a bonding coin buys on its curve with the minimum payout shown at the press", async (t) => {
  const { home, dialog, buy } = await openBuyDialog(t, CURVE_COIN);
  const minimumLine = dialog.getByText(new RegExp(`at least ([\\d.,]+) ${CURVE_COIN}`));
  const original = await minimumLine.innerText();
  await dialog.getByRole("textbox", { name: "Max slippage" }).fill("1.25");
  await dialog.getByText(original, { exact: true }).waitFor({ state: "hidden" });
  const displayed = (await minimumLine.innerText()).match(new RegExp(`at least ([\\d.,]+) ${CURVE_COIN}`))?.[1];
  assert.ok(displayed, "the selected slippage displays a minimum payout");

  const build = home.page.waitForRequest((request) =>
    new URL(request.url()).pathname === "/api/social/trades/curve-buy" && request.method() === "POST");
  await buy.click();
  assert.equal(await home.page.getByRole("dialog", { name: / in [123]s/ }).count(), 0);
  const { min_out } = (await build).postDataJSON() as { min_out: string };
  assert.equal(amtExact({ n: BigInt(min_out), scale: 9 }, "floor"), displayed);
  assert.equal((await home.wallet.next(15_000)).kind, "signTransaction");
  await home.wallet.approve();
  await dialog.getByRole("button", { name: /Bought/ }).waitFor({ timeout: 15_000 });
  assert.equal(home.wallet.requests().length, 1);
  const kinds = (await stub.trades()).map((each) => `${each.kind} ${each.symbol}`);
  assert.ok(kinds.includes(`sponsor ${CURVE_COIN}`), `the curve built the buy: ${kinds.join(", ")}`);
  assert.ok(!kinds.some((kind) => kind.startsWith("quote")), "no swap quote for a coin on its curve");
});

test("desktop: a worse curve move during the countdown stops before signing", async (t) => {
  const { home, dialog, buy } = await openBuyDialog(t, CURVE_COIN, undefined, true);
  await dialog.getByRole("textbox", { name: "Max slippage" }).fill("0.5");
  const minimum = new RegExp(`at least ([\\d.,]+) ${CURVE_COIN}`);
  const quotedMinimum = async () => (await dialog.getByText(minimum).innerText()).match(minimum)![1]!;
  const original = await quotedMinimum();
  await buy.click();
  await home.page.getByRole("dialog", { name: / in [123]s/ }).waitFor();
  await stub.advanceCurve(CURVE_COIN, 250_000_000_000n);
  await dialog.getByText(/^Quote updated\. Buy at least/).waitFor({ timeout: 15_000 });
  const updated = await quotedMinimum();
  assert.ok(Number(updated.replaceAll(",", "")) < Number(original.replaceAll(",", "")), "the new minimum is visible");
  assert.equal(home.wallet.requests().length, 0, "a lower payout needs a fresh press");
  assert.ok(!(await stub.trades()).some((each) => each.symbol === CURVE_COIN), "no trade built");

  const build = home.page.waitForRequest((request) =>
    new URL(request.url()).pathname === "/api/social/trades/curve-buy" && request.method() === "POST");
  await buy.click();
  const { min_out } = (await build).postDataJSON() as { min_out: string };
  assert.equal(amtExact({ n: BigInt(min_out), scale: 9 }, "floor"), updated);
  assert.equal((await home.wallet.next(15_000)).kind, "signTransaction");
  await home.wallet.reject();
});

test("desktop: dismissing the countdown buys nothing", async (t) => {
  const { home, dialog, buy } = await openBuyDialog(t, CURVE_COIN, undefined, true);
  const before = home.wallet.requests().length;
  await buy.click();
  await home.page.getByRole("dialog", { name: / in [123]s/ }).waitFor();
  await home.page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: /^Buy MOON/ }).waitFor();
  await new Promise((resolve) => setTimeout(resolve, 4_500));
  assert.equal(home.wallet.requests().length, before, "no signing request after the dialog closed");
  assert.ok(!(await stub.trades()).some((each) => each.symbol === CURVE_COIN), "no trade built");
});

test("desktop: a graduated coin buys on the swap", async (t) => {
  await buyThroughDialog(t, "AUG");
});

test("desktop: Shift+Enter on the ⚡ opens the buy dialog", async (t) => {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.page.route((url) => url.hostname === "api-sui.cetus.zone", (route) => route.fulfill({ status: 503, body: "" }));
  await home.row("AUG").waitFor();
  await home.row("AUG").hover();
  const bolt = home.buyButton("AUG");
  await bolt.waitFor();
  await bolt.focus();
  await home.page.keyboard.press("Shift+Enter");
  const dialog = home.page.getByRole("dialog", { name: /Buy AUG/ });
  await dialog.waitFor({ timeout: 15_000 });
  assert.equal(home.wallet.requests().length, 0, "the dialog asks nothing of the wallet until Buy");
});

test("desktop: a presale coin with a pool buys on the swap", async (t) => {
  await buyThroughDialog(t, PRESALE_COIN, () => stub.addCoin({ lane: "graduated", symbol: PRESALE_COIN }));
  assert.ok((await stub.trades()).some((each) => each.kind === "quote" && each.symbol === PRESALE_COIN), "the swap quoted the sale's coin");
});
