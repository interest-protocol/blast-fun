/**
 * The Trade page with a wallet that signs, on a computer and on a phone: a buy, a sale, a limit that is placed and
 * cancelled, and a DCA. The wallet's key is a throwaway, and the order service, the backend and the node are the stub's.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import type { Locator } from "playwright-core";

import { BASE_URL, COINS, CURVE_COIN, FRAMES, eventually, expectTradeReceipt, leastOut, openHome, passDoubleTap, stub, type Frame, type Home } from "../lib/home.ts";
import { openOrderService } from "../lib/orders.ts";
import type { SignRequest } from "../lib/wallet.ts";
import { POOL_COIN } from "../stub/board.ts";
import { FIXTURE_DEPLOYMENT } from "../stub/coin-fixtures.ts";

const SUI = "0x2::sui::SUI";
const TEN_SUI = 10_000_000_000n;
const KEEPER = 50_000_000n;
const sameType = (a: string, b: string) => a.replace(/^0x0*/, "") === b.replace(/^0x0*/, "");

/** The page on `symbol`, with the order service in place and its market stamped with the deployment the page expects. */
async function openTrade(t: TestContext, frame: Frame, symbol: string, type?: "limit" | "dca") {
  const home = await openHome(t, { frame, signedIn: true, reducedMotion: true });
  const { page } = home;
  const service = await openOrderService(home);
  const live = deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!);
  await page.route("**/api/launchpad/market/**", async (route) => {
    const response = await route.fetch().catch(() => null);
    // A read still on its way when the page closes has no text left to give.
    const body = await response?.text().catch(() => null);
    if (!response || typeof body !== "string") return route.abort("failed").catch(() => undefined);
    return route.fulfill({ response, body: body.replaceAll(FIXTURE_DEPLOYMENT, live) }).catch(() => undefined);
  });
  const params = new URLSearchParams({ ...(type ? { type } : {}), coin: COINS[symbol]!.coinType });
  await page.goto(`${BASE_URL}/trade?${params}`, { timeout: 60_000 });
  await page.locator("[data-trade-page]").waitFor({ timeout: 90_000 });
  return { home, page, service };
}

const windowOf = ({ page }: Home, name: string | RegExp) => page.getByRole("dialog", { name });
const mainAction = (form: Locator) => form.locator("[data-trade]");
/** A coin's row in the list on screen: a phone keeps its other lists beside it, inert. */
const rowOf = ({ page }: Home, symbol: string) => page.locator('[data-slot="data-row"]:not([inert] *)').filter({ hasText: symbol, visible: true }).first();
/** The one button in a phone's thumb row. */
const thumbButton = ({ page }: Home, name: string) => page.locator("[data-second-bar]").getByRole("button", { name, exact: true });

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
  const [split] = commands.flatMap((command) => (command.SplitCoins ? [command.SplitCoins] : []));
  const taken = split!.amounts.map((amount) => {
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

/** A new order's form: on the page on a computer, in a window on a phone. */
async function orderForm(home: Home, frame: Frame, type: "limit" | "dca") {
  const title = type === "limit" ? "Limit order" : "DCA";
  if (frame === "desktop") return home.page.locator(`section[aria-label="${title}"]`);
  await thumbButton(home, type === "limit" ? "New limit" : "New DCA").click();
  const form = windowOf(home, title);
  await form.waitFor();
  return form;
}

/** Leaves the phone's order window, which stays open for a next order. */
async function leaveForm(home: Home, frame: Frame, form: Locator) {
  if (frame === "desktop") return;
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await form.waitFor({ state: "hidden" });
}

for (const frame of Object.keys(FRAMES) as Frame[]) {
  test(`${frame}: a buy at the price of now is signed once and bought`, async (t) => {
    const { home, page } = await openTrade(t, frame, POOL_COIN);
    let form = page.locator('section[aria-label="Swap"]');
    if (frame === "phone") {
      // The wallet's list names the page's coin, which the button then opens on.
      await rowOf(home, POOL_COIN).waitFor({ timeout: 30_000 });
      await thumbButton(home, "Swap").click();
      form = windowOf(home, `Buy ${POOL_COIN}`);
    }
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
    let form = page.locator('section[aria-label="Swap"]');
    if (frame === "phone") {
      // A coin you hold opens on its sale.
      await rowOf(home, CURVE_COIN).getByRole("button").first().click({ timeout: 30_000 });
      form = windowOf(home, `Sell ${CURVE_COIN}`);
    } else await form.getByRole("button", { name: "Swap sell and receive coins" }).click({ timeout: 45_000 });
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
    const { home, page, service } = await openTrade(t, frame, POOL_COIN, "limit");
    const form = await orderForm(home, frame, "limit");
    const amount = form.getByRole("textbox", { name: "You pay", exact: true });
    await amount.fill("10", { timeout: 45_000 });

    const request = await press(home, form, "Place limit buy");
    const order = orderIn(request);
    assert.equal(order.sender, home.wallet.address);
    assert.equal(order.call, "order::create_order");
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
    await leaveForm(home, frame, form);

    if (frame === "desktop") await page.getByRole("button", { name: `Cancel the ${POOL_COIN} order` }).click({ timeout: 20_000 });
    else await rowOf(home, POOL_COIN).getByRole("button").first().click({ timeout: 20_000 });
    const sheet = windowOf(home, "Limit order");
    await sheet.getByRole("button", { name: "Cancel order", exact: true }).click();
    assert.deepEqual(service.cancelled, [], "the first press only asks");
    await sheet.getByRole("button", { name: "Confirm cancel", exact: true }).click();
    await page.getByText("No limits waiting").filter({ visible: true }).waitFor({ timeout: 20_000 });
    assert.deepEqual(service.cancelled, [asked.id]);
    await sheet.waitFor({ state: "hidden" });

    await page.getByRole("radio", { name: "Past", exact: true }).filter({ visible: true }).click();
    await rowOf(home, POOL_COIN).getByText("Cancelled").waitFor({ timeout: 15_000 });
    assert.equal(home.wallet.requests().length, 2, "a cancel asks for no new signature");
  });

  test(`${frame}: a DCA is placed for the wallet itself and listed`, async (t) => {
    const { home, service } = await openTrade(t, frame, POOL_COIN, "dca");
    const form = await orderForm(home, frame, "dca");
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
    await leaveForm(home, frame, form);
    await rowOf(home, POOL_COIN).filter({ hasText: "0 of 5" }).waitFor({ timeout: 20_000 });
    assert.equal(transactions(home).length, 1, "one transaction for one press");
  });

  test(`${frame}: a limit declined in the wallet places nothing and keeps the form`, async (t) => {
    const { home, service } = await openTrade(t, frame, POOL_COIN, "limit");
    const form = await orderForm(home, frame, "limit");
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
  const { page } = await openTrade(t, "desktop", CURVE_COIN, "dca");
  await page.setViewportSize({ width: 1440, height: 724 });
  const form = page.locator('section[aria-label="DCA"]');
  await form.getByRole("switch", { name: "Only below a market cap" }).click({ timeout: 45_000 });
  const field = form.getByRole("textbox", { name: "Only below a market cap" });
  await field.waitFor();
  await eventually(async () => {
    const [box, button] = await Promise.all([field.boundingBox(), mainAction(form).boundingBox()]);
    return !!box && !!button && box.y > 0 && box.y + box.height <= button.y;
  }, "the field stands over the button");
  if (process.env.E2E_ARTIFACTS) await page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/dca-cap.png` });
});
