/**
 * The Portfolio page with a wallet that signs, on a computer and on a phone: a buy, a sale, a limit that is placed and
 * cancelled, and a DCA. The wallet's key is a throwaway, and the order service, the backend and the node are the stub's.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import type { Locator } from "playwright-core";

import { BASE_URL, COINS, CURVE_COIN, FRAMES, eventually, expectTradeReceipt, leastOut, openHome, passDoubleTap, stub, type Frame, type Home } from "../lib/home.ts";
import { openOrderService, serveDeployedMarkets } from "../lib/orders.ts";
import type { SignRequest } from "../lib/wallet.ts";
import { POOL_COIN } from "../stub/board.ts";

const SUI = "0x2::sui::SUI";
const TEN_SUI = 10_000_000_000n;
const KEEPER = 50_000_000n;
const sameType = (a: string, b: string) => a.replace(/^0x0*/, "") === b.replace(/^0x0*/, "");

/** The page on `symbol`, with the order service in place and its market stamped with the deployment the page expects. */
async function openTrade(t: TestContext, frame: Frame, symbol: string) {
  const home = await openHome(t, { frame, signedIn: true, reducedMotion: true });
  const { page } = home;
  const service = await openOrderService(home);
  await serveDeployedMarkets(page);
  await page.goto(`${BASE_URL}/portfolio?${new URLSearchParams({ coin: COINS[symbol]!.coinType })}`, { timeout: 60_000 });
  await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
  return { home, page, service };
}

/** On a computer a form stands in the card beside the chart, on a phone in a sheet. */
const windowOf = ({ page }: Home, name: string | RegExp) => page.getByRole("dialog", { name }).or(page.locator("[data-side-page]").and(page.getByRole("region", { name })));
const mainAction = (form: Locator) => form.locator("[data-trade]");
/** Starts a new trade of the page's coin. A coin the wallet has says Buy where another says Swap. On a phone, or as narrow, the coin is opened first. */
async function start({ page }: Home, name: "Swap" | "Limit" | "DCA") {
  const act = page.locator('[aria-label="Something new"], section[aria-label="Selected"]').or(page.getByRole("dialog"))
    .getByRole("button", { name: name === "Swap" ? /^(Swap|Buy)$/ : name, exact: true }).filter({ visible: true }).first();
  const type = new URL(page.url()).searchParams.get("coin");
  if (page.viewportSize()!.width < 760) await page.locator(`[data-board-item="${type}"]`).click({ timeout: 30_000 });
  await act.click({ timeout: 30_000 });
}
const show = ({ page }: Home, name: RegExp) => page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name }).click({ timeout: 30_000 });
const row = ({ page }: Home, symbol: string, kind: string) => page.locator("[data-board-item]").filter({ hasText: symbol }).filter({ hasText: kind }).first();

/** Presses the main button once it says `verb`, and gives what the wallet is asked to sign. */
async function press(home: Home, form: Locator, verb: string): Promise<SignRequest> {
  const button = mainAction(form).and(form.getByRole("button", { name: verb, exact: true })).and(form.locator(':not([aria-disabled="true"])'));
  await button.waitFor({ timeout: 45_000 });
  await passDoubleTap(home.page);
  await button.click();
  const request = await home.wallet.next(20_000);
  assert.equal(request.kind, "signTransaction");
  return request;
}

const transactions = (home: Home) => home.wallet.requests().filter(({ kind }) => kind === "signTransaction");

/** The order in the bytes the wallet was shown: its one contract call, what it pays with, and the SUI it takes. */
function orderIn({ bytes }: SignRequest) {
  const { commands, inputs, sender } = Transaction.from(bytes).getData();
  const calls = commands.flatMap((command) => (command.MoveCall ? [command.MoveCall] : []));
  const taken = commands.flatMap((command) => command.SplitCoins?.amounts ?? []).map((amount) => {
    const raw = Buffer.from(inputs[(amount as { Input: number }).Input]!.Pure!.bytes, "base64");
    return raw.readBigUInt64LE();
  });
  assert.equal(calls.length, 1, "one call and no more");
  return { sender, call: `${calls[0]!.module}::${calls[0]!.function}`, types: calls[0]!.typeArguments, taken };
}

async function expectPlaced(home: Home, title: string, request: SignRequest) {
  const toast = home.page.locator("[data-sonner-toast]").filter({ hasText: title, visible: true }).last();
  await toast.waitFor({ timeout: 20_000 });
  const digest = TransactionDataBuilder.getDigestFromBytes(Buffer.from(request.bytes, "base64"));
  assert.ok((await toast.getByRole("link", { name: "View transaction" }).getAttribute("href"))!.includes(digest), "the receipt leads to what was signed");
}

/** A new order's form, in its window. */
async function orderForm(home: Home, type: "limit" | "dca") {
  await start(home, type === "limit" ? "Limit" : "DCA");
  const form = windowOf(home, type === "limit" ? /limit order$/i : /DCA$/);
  await form.waitFor();
  return form;
}

/** Leaves the order window, which stays open for a next order. */
async function leaveForm(form: Locator) {
  await form.getByRole("button", { name: /^(Close|Back)$/ }).click();
  await form.waitFor({ state: "hidden" });
}

for (const frame of Object.keys(FRAMES) as Frame[]) {
  test(`${frame}: a buy at the price of now is signed once and bought`, async (t) => {
    const { home, page } = await openTrade(t, frame, POOL_COIN);
    await start(home, "Swap");
    const form = windowOf(home, `Buy ${POOL_COIN}`);
    const amount = form.getByRole("textbox", { name: "You pay", exact: true });
    await amount.fill("10", { timeout: 45_000 });
    await leastOut(form, POOL_COIN).waitFor({ timeout: 20_000 });
    const request = await press(home, form, `Buy ${POOL_COIN}`);
    await home.wallet.approve();
    await expectTradeReceipt(page, new RegExp(`Bought .*${POOL_COIN}`), request);
    await eventually(async () => await amount.inputValue() === "", "an empty form for the next trade");
    assert.equal(transactions(home).length, 1, "one signature for one press");
    const kinds = (await stub.trades()).filter(({ symbol }) => symbol === POOL_COIN).map(({ kind }) => kind);
    assert.equal(kinds.filter((kind) => kind === "create").length, 1, `one trade was built: ${kinds.join(", ")}`);
  });

  test(`${frame}: a sale on the curve is signed once and sold`, async (t) => {
    const { home, page } = await openTrade(t, frame, CURVE_COIN);
    if (frame === "phone") await row(home, CURVE_COIN, "").click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Sell", exact: true }).click({ timeout: 30_000 });
    const form = windowOf(home, `Sell ${CURVE_COIN}`);
    const amount = form.getByRole("textbox", { name: "You sell", exact: true });
    await form.getByRole("button", { name: `Pay with ${CURVE_COIN}. Change coin` }).waitFor({ timeout: 20_000 });
    await amount.fill("1000");
    await leastOut(form, "SUI").waitFor({ timeout: 20_000 });
    const request = await press(home, form, `Sell ${CURVE_COIN}`);
    const calls = Transaction.from(request.bytes).getData().commands.flatMap(({ MoveCall }) => (MoveCall?.module === "launch" ? [MoveCall.function] : []));
    assert.deepEqual(calls, ["sell"]);
    await home.wallet.approve();
    await expectTradeReceipt(page, new RegExp(`Sold .*${CURVE_COIN}`), request);
    assert.equal(transactions(home).length, 1, "one signature for one press");
  });

  test(`${frame}: a limit is placed, listed and cancelled`, async (t) => {
    const { home, page, service } = await openTrade(t, frame, POOL_COIN);
    const form = await orderForm(home, "limit");
    const amount = form.getByRole("textbox", { name: "You pay", exact: true });
    await amount.fill("10", { timeout: 45_000 });

    const request = await press(home, form, "Place limit buy");
    const order = orderIn(request);
    assert.equal(order.sender, home.wallet.address);
    assert.equal(order.call, "order::create_order_with_integrator_fee");
    assert.ok(sameType(order.types[0]!, SUI) && sameType(order.types[1]!, COINS[POOL_COIN]!.coinType), "SUI for the page's coin");
    assert.deepEqual(order.taken, [TEN_SUI, KEEPER], "what was typed, and the gas the form names");
    const [asked] = service.asked;
    assert.ok(asked?.kind === "limit" && asked.request.outputToInputExchangeRate > 0);
    assert.equal(asked.request.expiryDurationMs, 7 * 86_400_000, "the week the form shows");
    await home.wallet.approve();
    await expectPlaced(home, "Limit buy placed", request);
    assert.equal(await amount.inputValue(), "", "an empty form for the next order");
    assert.equal(service.registered.length, 1, "the terms were signed once");
    assert.deepEqual(home.wallet.requests().map(({ kind }) => kind), ["signPersonalMessage", "signTransaction"]);
    await leaveForm(form);

    await show(home, /Limits/);
    await row(home, POOL_COIN, "").click({ timeout: 20_000 });
    await page.getByRole("button", { name: "Cancel limit", exact: true }).click({ timeout: 20_000 });
    assert.deepEqual(service.cancelled, [], "the first press only asks");
    await page.getByRole("button", { name: "Confirm cancel", exact: true }).click();
    await eventually(async () => service.cancelled.length === 1, "the cancel");
    await page.getByText("No limits waiting").filter({ visible: true }).waitFor({ timeout: 20_000 });
    assert.deepEqual(service.cancelled, [asked.id]);

    // The ended limit's sheet goes with it on a phone, so the page under it takes the press.
    await page.getByRole("button", { name: "Past orders" }).click();
    await windowOf(home, "Past orders").getByText("Cancelled").first().waitFor({ timeout: 15_000 });
    assert.equal(home.wallet.requests().length, 2, "a cancel asks for no new signature");
  });

  test(`${frame}: a DCA is placed for the wallet itself and listed`, async (t) => {
    const { home, page, service } = await openTrade(t, frame, POOL_COIN);
    const form = await orderForm(home, "dca");
    const amount = form.getByRole("textbox", { name: "Total to spend", exact: true });
    await amount.fill("10", { timeout: 45_000 });
    const request = await press(home, form, "Start DCA");
    const order = orderIn(request);
    assert.equal(order.sender, home.wallet.address);
    assert.deepEqual(order.taken, [TEN_SUI, 5n * KEEPER], "what was typed, and gas for each of five buys");
    const [asked] = service.asked;
    assert.ok(asked?.kind === "dca");
    assert.deepEqual([asked.request.tradesAmount, asked.request.frequencyMs, asked.request.coinPerTradeAmount], [5, 3_600_000, TEN_SUI / 5n], "five buys, an hour apart");
    assert.equal(asked.request.customRecipient, undefined);
    await home.wallet.approve();
    await expectPlaced(home, "DCA started", request);
    await leaveForm(form);
    await show(home, /DCAs/);
    await row(home, POOL_COIN, "").click({ timeout: 20_000 });
    await page.getByText("0 of 5", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
    assert.equal(transactions(home).length, 1, "one transaction for one press");
  });

  test(`${frame}: a limit declined in the wallet places nothing and keeps the form`, async (t) => {
    const { home, service } = await openTrade(t, frame, POOL_COIN);
    const form = await orderForm(home, "limit");
    const amount = form.getByRole("textbox", { name: "You pay", exact: true });
    await amount.fill("10", { timeout: 45_000 });
    await press(home, form, "Place limit buy");
    await home.wallet.reject();
    await form.getByText("You declined in your wallet. Nothing was sent.").waitFor({ timeout: 15_000 });
    assert.equal(await amount.inputValue(), "10");
    assert.equal(service.asked.length, 1);
    assert.ok(!home.net.fullnode.some((call) => call.startsWith("TransactionExecutionService/ExecuteTransaction")), "nothing reached the chain");
  });
}

test("desktop: on a short window, a DCA's market cap opens clear of the pinned button", async (t) => {
  const { home, page } = await openTrade(t, "desktop", CURVE_COIN);
  await page.setViewportSize({ width: 1440, height: 724 });
  const form = await orderForm(home, "dca");
  await form.getByRole("switch", { name: "Only below a market cap" }).click({ timeout: 45_000 });
  const field = form.getByRole("textbox", { name: "Only below a market cap" });
  await field.waitFor();
  await eventually(async () => {
    const [box, button] = await Promise.all([field.boundingBox(), mainAction(form).boundingBox()]);
    return !!box && !!button && box.y > 0 && box.y + box.height <= button.y;
  }, "the field stands over the button");
  if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/dca-cap.png` });
});

/** The window at another width, after the page has seen it. */
async function resize({ page }: Home, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(600);
}

for (const [from, to] of [[1_440, 700], [700, 1_440]] as const) for (const type of ["limit", "dca"] as const) {
  test(`desktop: a ${type} that is with the wallet cannot be pressed again when the window goes from ${from} to ${to}`, async (t) => {
    const { home, service } = await openTrade(t, "desktop", POOL_COIN);
    await resize(home, from);
    const form = await orderForm(home, type);
    await form.getByRole("textbox", { name: type === "limit" ? "You pay" : "Total to spend", exact: true }).fill("10", { timeout: 45_000 });
    const verb = type === "limit" ? "Place limit buy" : "Start DCA";
    const request = await press(home, form, verb);
    await resize(home, to);
    if (process.env.E2E_ARTIFACTS) await home.page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/kept-${type}-${to}.png` });
    const button = mainAction(form).filter({ visible: true });
    assert.equal(await button.count(), 1, "the form is still in sight");
    assert.ok(await button.evaluate((at: HTMLButtonElement) => at.disabled || at.getAttribute("aria-disabled") === "true" || at.getAttribute("aria-busy") === "true"), "and still locked");
    // Clear of the narrow window's bottom bar, or the press would be on that.
    const reached = await button.evaluate((at) => {
      at.scrollIntoView({ block: "center" });
      const { x, y, width, height } = at.getBoundingClientRect();
      return at.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert.ok(reached, "nothing covers the button");
    await button.click({ force: true });
    await home.page.waitForTimeout(800);
    assert.deepEqual([service.asked.length, transactions(home).length], [1, 1], "one order for one press");
    await home.wallet.approve();
    await expectPlaced(home, type === "limit" ? "Limit buy placed" : "DCA started", request);
    await leaveForm(form);
    await home.page.locator('section[aria-label="Selected"]').filter({ visible: true }).waitFor({ state: to < 760 ? "hidden" : "visible" });
  });
}

test("desktop: a withdrawal stays as it is when the window gets narrow, and the swap under it has the keyboard after it", async (t) => {
  const { home, page } = await openTrade(t, "desktop", POOL_COIN);
  await start(home, "Swap");
  const swap = windowOf(home, `Buy ${POOL_COIN}`);
  await swap.getByRole("textbox", { name: "You pay", exact: true }).waitFor({ timeout: 45_000 });
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  const wallet = windowOf(home, "Withdraw");
  await wallet.locator(".ws-cr").first().click({ timeout: 20_000 });
  const field = wallet.locator("#ws-wd-amt");
  await field.fill("1", { timeout: 20_000 });
  await resize(home, 700);
  assert.equal(await field.inputValue(), "1");
  await resize(home, 1_440);
  assert.equal(await field.inputValue(), "1");
  await wallet.getByRole("button", { name: "Back", exact: true }).first().click();
  await swap.waitFor();
  await eventually(async () => await swap.evaluate((at) => at.contains(document.activeElement)), "the keyboard is in the swap again");
});

test("desktop: Swap in the header's portfolio is the page's own, so there is only one", async (t) => {
  const { home, page } = await openTrade(t, "desktop", POOL_COIN);
  await start(home, "Swap");
  await windowOf(home, `Buy ${POOL_COIN}`).getByRole("textbox", { name: "You pay", exact: true }).fill("10", { timeout: 45_000 });
  await page.locator('[data-header-balance="ready"]').first().click({ timeout: 20_000 });
  const portfolio = page.locator("#pf-sheet");
  await portfolio.getByRole("button", { name: "Swap", exact: true }).click({ timeout: 20_000 });
  await portfolio.waitFor({ state: "hidden" });
  await page.waitForTimeout(1_000);
  assert.equal(await page.getByRole("dialog").count(), 0, "no window over the page");
  assert.equal(await page.getByRole("textbox", { name: "You pay", exact: true }).count(), 1, "one form to trade in");
});

test("desktop: Swap is the page's own also after coming from Home", async (t) => {
  const { home, page } = await openTrade(t, "desktop", POOL_COIN);
  await page.goto(BASE_URL, { timeout: 60_000 });
  await page.locator('[data-header-balance="ready"]').first().waitFor({ timeout: 60_000 });
  await page.evaluate(() => { (window as unknown as { kept: boolean }).kept = true; });
  await page.locator('a[href="/portfolio"]').filter({ visible: true }).first().click();
  await page.locator("[data-trade-page]").waitFor({ timeout: 60_000 });
  assert.ok(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept), "the page was not loaded again");
  await row(home, POOL_COIN, "").click({ timeout: 45_000 });
  await page.locator('section[aria-label="Selected"]').getByRole("button", { name: "Buy", exact: true }).click({ timeout: 45_000 });
  await windowOf(home, /^(Buy|Swap)/).getByRole("textbox", { name: "You pay", exact: true }).waitFor({ timeout: 45_000 });
  await page.locator('[data-header-balance="ready"]').first().click({ timeout: 20_000 });
  const portfolio = page.locator("#pf-sheet");
  await portfolio.getByRole("button", { name: "Swap", exact: true }).click({ timeout: 20_000 });
  await portfolio.waitFor({ state: "hidden" });
  await page.waitForTimeout(1_000);
  assert.equal(await page.getByRole("dialog").count(), 0, "no window over the page");
  assert.equal(await page.getByRole("textbox", { name: "You pay", exact: true }).count(), 1, "one form to trade in");
});

test("desktop: a withdrawal opened in a narrow window keeps what was typed when it gets wide, and back", async (t) => {
  const { home, page } = await openTrade(t, "desktop", POOL_COIN);
  await resize(home, 700);
  await page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true }).click({ timeout: 30_000 });
  await page.locator(".ws-cr").filter({ visible: true }).first().click({ timeout: 20_000 });
  const field = page.locator("#ws-wd-amt").filter({ visible: true });
  await field.fill("1", { timeout: 20_000 });
  for (const width of [1_440, 700]) {
    await resize(home, width);
    assert.equal(await field.inputValue({ timeout: 20_000 }), "1", `at ${width}`);
  }
});
