/**
 * The desktop coin buy dialog is the Swap dialog opened with the coin on the get side (`openBuy(swap, coin)`),
 * from Shift+click or Shift+Enter on a lane row's ⚡ quick-buy pill. A coin on its bonding curve trades on its
 * curve (the controller quick buy drives); a graduated coin, or a presale coin with a pool, trades on the swap.
 *
 * Each case walks the same flow: open, the get line shows a quote, Buy counts three seconds with Undo, the
 * wallet gets one signing request, approve shows Bought.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { openHome } from "../lib/home.ts";

async function buyThroughDialog(t: TestContext, symbol: string): Promise<void> {
  const home = await openHome(t, { frame: "desktop", signedIn: true });
  await home.row(symbol).waitFor();
  await home.row(symbol).hover();
  const bolt = home.buyButton(symbol);
  await bolt.waitFor();
  await bolt.click({ modifiers: ["Shift"] });

  const dialog = home.page.getByRole("dialog", { name: new RegExp(`Buy ${symbol}`) });
  await dialog.waitFor({ timeout: 15_000 });
  const buy = dialog.getByRole("button", { name: new RegExp(`^Buy ${symbol}`) });
  await home.page.waitForFunction(
    (el) => el instanceof HTMLButtonElement && !el.disabled,
    await buy.elementHandle(),
    { timeout: 15_000 },
  );
  const line = await dialog.innerText();
  assert.match(line, new RegExp(`at least [\\d.,]+[KMB]? ${symbol}`), "the get line shows a quote");

  const before = home.wallet.requests().length;
  await buy.click();
  await dialog.getByRole("button", { name: /Undo/ }).waitFor({ timeout: 2_000 });
  const request = await home.wallet.next(15_000);
  assert.equal(request.kind, "signTransaction");
  await home.wallet.approve();
  await dialog.getByRole("button", { name: /Bought/ }).waitFor({ timeout: 15_000 });
  assert.equal(home.wallet.requests().length - before, 1, "one signing request");
  process.stderr.write(`buy-dialog ${symbol}: ${JSON.stringify(home.net.relayed)}\n`);
}

const TRIGGER = "TRIGGER: DesktopHome does not mount <SwapHost /> or call openBuy on Shift+click / Shift+Enter of the ⚡ pill yet";

test("desktop: a bonding coin buys on its curve", {
  todo: "FULLNODE: the curve read (launch object and balances) and the adapter's build and simulate go to the Sui node over gRPC, which the loopback-only harness does not serve; also " + TRIGGER,
});

test("desktop: a graduated coin buys on the swap", { todo: TRIGGER }, async (t) => {
  await buyThroughDialog(t, "AUG");
});

test("desktop: a presale coin with a pool buys on the swap", {
  todo: "STUB: the stub board has no presale coin with a pool (every coin has presale_id null); also " + TRIGGER,
});
