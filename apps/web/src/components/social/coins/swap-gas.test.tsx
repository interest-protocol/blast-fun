import assert from "node:assert/strict";
import test from "node:test";
import { mountSwap } from "../../../../test/fixtures/social/coins/coins.test-support.tsx";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import { isOff } from "../../../../test/fixtures/social/test-dom.ts";
import type { CoinSheetTrading } from "./SwapForm";

const TSUI = { ...FIXTURE_COINS[1]!, key: "tsui", symbol: "TSUI", coinType: "0x963331df9a26c8674c33eb97655fe44807d5ff1aa4092bcbe2bdbe044b17b03d::test_sui::TEST_SUI", atoms: 9949790000000000n };
const MESSAGE = "Blast can’t pay the network fee right now. Your wallet needs at least 0.002820419 native SUI. Add SUI and try again.";

function trading(trade: CoinSheetTrading["trade"]): CoinSheetTrading {
  return { signedIn: true, onSignIn: () => undefined, listCoins: async () => [], trade,
    requestQuote: async (request) => ({ status: "ok", httpStatus: 200, body: {
      ...fixtureQuote(request, [TSUI, ...FIXTURE_COINS], { quote: "ok", trade: "ok", signedIn: true, fee: "sponsored" }, Date.now()),
      in_coin: TSUI.coinType, quote_id: `quote-${request.amount_in}`, offer_refused: null,
    } }),
  };
}

test("zero native SUI fee refusal is a wrapping alert, never a payable button or Free summary", async (t) => {
  let submits = 0;
  const kit = trading(async () => { submits += 1; return { status: "fee_required", feeMist: "2350349", payable: false, message: MESSAGE }; });
  const screen = await mountSwap(t, kit, { inCoin: TSUI });
  await screen.type("100000"); await screen.settle();
  await screen.press();
  assert.equal(submits, 1);
  assert.equal(isOff(screen.trade()), true);
  assert.equal(screen.trade().textContent, "Can’t trade right now", "the alert says what to add");
  assert.equal(screen.container.querySelector('[role="alert"]')?.textContent, MESSAGE);
  assert.doesNotMatch(screen.container.textContent!, /Free|Not enough TSUI/);
  await screen.act(async () => screen.trade().click());
  assert.equal(submits, 1);
  await screen.type("100001"); await screen.settle();
  assert.equal(screen.container.querySelector('[role="alert"]'), null, "editing starts a new amount, with no stale error or fee consent");
  assert.doesNotMatch(screen.trade().textContent!, /Pay/);
});

test("terminal failure stays disabled after the old error timer and quotes cannot retry it", async (t) => {
  let submits = 0;
  const message = "This trade could not be confirmed. Check your wallet before retrying.";
  const screen = await mountSwap(t, trading(async () => { submits += 1; return { status: "failed", code: "execution_unconfirmed", message }; }), { inCoin: TSUI });
  await screen.type("100000"); await screen.settle();
  await screen.press();
  await screen.act(async () => { await new Promise((resolve) => setTimeout(resolve, 3200)); });
  assert.equal(isOff(screen.trade()), true);
  assert.equal(screen.container.querySelector('[role="alert"]')?.textContent, message);
  assert.ok(screen.trade().textContent!.length < 40, "explanations stay out of the button");
  await screen.act(async () => screen.trade().click());
  assert.equal(submits, 1);
});

test("paying an affordable fee requires a second press with the same attempt key and matching summary", async (t) => {
  const asks: Parameters<CoinSheetTrading["trade"]>[0][] = [];
  const screen = await mountSwap(t, trading(async (ask) => { asks.push(ask); return asks.length === 1 ? { status: "fee_required", feeMist: "2350349" } : { status: "failed", code: "price_moved", message: "Price moved. Refresh the quote." }; }), { inCoin: TSUI });
  await screen.type("100000"); await screen.settle();
  await screen.press();
  assert.equal(screen.trade().textContent, "Swap", "the fee is a row; the button keeps its verb");
  assert.match(screen.container.textContent!, /Network feeUp to 0\.002820419\u00a0SUI/);
  assert.doesNotMatch(screen.container.textContent!, /Free/);
  assert.match(screen.container.querySelector('[role="status"]:not(.vh)')!.textContent!, /^Blast can’t pay the network fee right now\. Nothing was sent\. Press again to pay up to 0\.002820419\u00a0SUI\./);
  assert.equal(screen.container.querySelector('[role="alert"]'), null, "a question, not a failure");
  await screen.press();
  assert.equal(asks[1]?.maxFeeMist, "2820419");
  assert.equal(asks[1]?.idempotencyKey, asks[0]?.idempotencyKey);
});

test("a yes to the network fee is for one amount and one attempt", async (t) => {
  const asks: Parameters<CoinSheetTrading["trade"]>[0][] = [];
  const ends: Awaited<ReturnType<CoinSheetTrading["trade"]>>[] = [{ status: "fee_required", feeMist: "2350349" }, { status: "fee_required", feeMist: "2350349" }, { status: "failed", code: "rejected", message: "No transaction was made." }];
  const screen = await mountSwap(t, trading(async (ask) => { asks.push(ask); return ends[asks.length - 1] ?? { status: "traded" }; }), { inCoin: TSUI });
  const enter = async (amount: string) => { await screen.type(amount); await screen.settle(); };
  await enter("100000");
  await screen.press();
  await enter("100001");
  await enter("100000");
  assert.doesNotMatch(screen.container.textContent!, /Up to 0\.002820419/, "back at the first amount, the yes is gone");
  await screen.press();
  await screen.press();
  await screen.press();
  assert.deepEqual(asks.map(({ maxFeeMist }) => maxFeeMist), [null, null, "2820419", null], "a no in the wallet spends the yes");
});
