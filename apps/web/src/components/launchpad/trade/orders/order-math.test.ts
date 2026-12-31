import assert from "node:assert/strict";
import test from "node:test";

import { ORDER_CALLS, unexpectedCommand } from "./aftermath-orders.ts";
import { capAt, capAway, capTexts, dcaBlock, dcaFunded, dcaMost, dcaRequest, evenSplit, keeperSui, limitBlock, limitFunded, limitReceive, limitRequest, minimumPay, orderNetworkFee, orderPayChoice, orderSpendable, parseCap, percentAway, placedSub, rateAt, swapEstimate, swapFloor, swappedOrderAmount, swappedSpend, swapShortBlock, typedAmountBlock, wholeNumber, type OrderFunds, type OrderMarket } from "./order-math.ts";
import { parseTradeAmount } from "../amount.ts";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { amountWithSymbol, routedPaidText } from "#web/components/social/coins/pay-route.ts";

// A coin at $13.7K: 0.0000005 SUI per token, SUI at $0.56.
const market: OrderMarket = {
  coinType: "0xabc::joey::JOEY", symbol: "JOEY", decimals: 6,
  quoteType: "0x2::sui::SUI", quoteSymbol: "SUI", quoteDecimals: 9, poolKey: "cetus:0x9",
  cap: 13_700, quotePerToken: 0.0000005, quoteUsd: 0.56,
};
const wallet = `0x${"1".repeat(64)}`;
const SUI = 1_000_000_000n;

test("a market-cap trigger converts to Aftermath's output-per-input rate and back", () => {
  // Buying at a quarter lower cap gets a third more tokens per SUI than now.
  assert.equal(rateAt(market, "buy", 13_700 * 0.75).toFixed(0), String(Math.round((1 / 0.0000005) / 0.75)));
  // Selling at 2x gets twice the SUI per token.
  assert.equal(rateAt(market, "sell", 27_400), 0.000001);
  for (const side of ["buy", "sell"] as const) assert.ok(Math.abs(capAt(market, side, rateAt(market, side, 9_000)) - 9_000) < 1e-6);
});

const usdcMarket: OrderMarket = { ...market, quoteType: "0x" + "c".repeat(64) + "::usdc::USDC", quoteSymbol: "USDC", quoteDecimals: 6, quoteUsd: 1 };
/** A wallet holding `held` SUI that pays a SUI-quoted order; `over` for the other cases. */
const funds = (held: bigint | null, over: Partial<OrderFunds> = {}): OrderFunds => {
  const keeper = over.keeper ?? keeperSui(1);
  return { pay: { symbol: "SUI", decimals: 9, price: 0.56 }, swapping: false, balance: held, spendable: orderSpendable("buy", held, keeper), sui: null, keeper, feeBps: 30, ...over };
};
const buy = { side: "buy" as const, amount: 10n * SUI, target: 10_000, stop: null, expiryMs: 60_000 };
const sell = { side: "sell" as const, amount: 20_000_000_000_000n, target: 27_400, stop: null, expiryMs: 60_000 };
const dca = { side: "buy" as const, amount: 10n * SUI, trades: 5, everyMs: 60_000, limit: null };

test("a percent and a market cap write each other, on the side the order needs", () => {
  assert.equal(capAway(36_883, "buy", "25"), 36_883 * 0.75);
  assert.equal(capAway(36_883, "sell", "100"), 73_766);
  for (const none of ["", "0", "100", "250"]) assert.equal(capAway(36_883, "buy", none), null, `a buy ${none}% lower has no cap`);
  assert.equal(percentAway(36_883, 36_883 * 0.75), "25");
  assert.equal(percentAway(13_700, 12_672), "7.5");
  assert.equal(percentAway(36_883, 49), "99.8", "a cap above zero is never 100% lower");
  assert.equal(percentAway(13_700, 68_500), "400");
  assert.equal(percentAway(13_700, 13_700 * 0.875), "12.5");
  assert.equal(percentAway(2_000_000, 2_000_100), "0.005", "a small move is not no move");
});

test("two caps that differ never read the same", () => {
  assert.deepEqual(capTexts(13_700, 10_275), ["$13.7K", "$10.3K"]);
  assert.deepEqual(capTexts(1_950_001, 1_000_000), ["$1.95M", "$1M"]);
  assert.deepEqual(capTexts(0.25, 999_960), ["$0.25", "$1M"], "a cap above zero is never $0");
  assert.deepEqual(capTexts(2_000_000, 2_000_100), ["$2,000,000", "$2,000,100"]);
  assert.deepEqual(capTexts(1_600_000, 1_599_999.9), ["$1,600,000", "$1,599,999.9"]);
  assert.deepEqual(capTexts(1_600_000, 1_599_999.9999), ["$1,600,000", "$1,599,999.9999"]);
  assert.equal(limitBlock(market, { ...buy, target: 13_710 }, funds(20n * SUI))?.reason, "Set a market cap below $13,700");
});

test("the button names the first thing to fix, one at a time, and the field it is in", () => {
  const plenty = funds(20n * SUI);
  const asks = (draft: Partial<Omit<typeof buy, "target">> & { target?: number | null }) => {
    const found = limitBlock(market, { ...buy, ...draft }, plenty);
    return found && [found.field, found.reason];
  };
  assert.deepEqual(asks({ amount: 0n, target: null }), ["amount", "Enter an amount"]);
  assert.deepEqual(asks({ target: null }), ["target", "Set a market cap"]);
  assert.deepEqual(asks({ target: 20_000 }), ["target", "Set a market cap below $13.7K"]);
  assert.equal(asks({}), null);
  assert.deepEqual(asks({ expiryMs: 0 }), ["expiry", "Set when it expires"]);
  assert.deepEqual(asks({ expiryMs: 999 * 86_400_000 }), ["expiry", "Set a year or less"]);
  assert.deepEqual(asks({ expiryMs: Number.NaN }), ["expiry", "Expiry needs a whole number"]);
  const sells = funds(null, { pay: { symbol: "JOEY", decimals: 6 }, balance: sell.amount, spendable: sell.amount, sui: SUI });
  assert.equal(limitBlock(market, sell, sells), null);
  assert.equal(limitBlock(market, { ...sell, target: 9_000 }, sells)?.reason, "Set a market cap above $13.7K");
  assert.equal(limitBlock(market, { ...sell, stop: 14_000, stopOn: true }, sells)?.reason, "Set the stop loss below $13.7K");
  assert.equal(limitBlock(market, sell, { ...sells, sui: 1n })?.reason, "You need 0.08\u00a0SUI for gas");
  assert.equal(limitBlock(market, { ...sell, amount: sell.amount + 1n }, sells)?.reason, "Not enough JOEY");
});

test("limit orders carry the trigger, the stop loss and Blast's fee", () => {
  const fee = { feeBps: 30, feeRecipient: wallet };
  const sell = limitRequest(market, { side: "sell", amount: 20_000_000_000n, target: 27_400, stop: 9_590, expiryMs: 86_400_000 }, wallet, fee);
  assert.equal(sell.allocateCoinType, market.coinType);
  assert.equal(sell.buyCoinType, market.quoteType);
  assert.ok(sell.outputToInputStopLossExchangeRate! < sell.outputToInputExchangeRate);
  assert.deepEqual(sell.integratorFee, fee);
  const buy = limitRequest(market, { side: "buy", amount: 10n * SUI, target: 10_000, stop: null, expiryMs: 86_400_000 }, wallet, null);
  assert.equal(buy.allocateCoinType, market.quoteType);
  assert.equal(buy.integratorFee, undefined);
  assert.equal(buy.outputToInputStopLossExchangeRate, undefined);
});

test("under $5 the button offers the minimum, and that amount always goes; a wallet without it is told so", () => {
  const usdc = { symbol: "USDC", decimals: 6, price: 1 };
  const cases: readonly (readonly [string, OrderMarket, typeof buy | typeof sell, OrderFunds])[] = [
    ["SUI", market, { ...buy, amount: SUI }, funds(50n * SUI)],
    // Jose, 2026-12-23: 0.5 SUI into a USDSUI-quoted coin, $0.27 after the swap, and nothing said why.
    ["SUI swapped into the quote coin", usdcMarket, { ...buy, amount: SUI / 2n }, funds(50n * SUI, { swapping: true })],
    ["USDC swapped into SUI, gas kept", market, { ...buy, amount: 1_000_000n }, funds(null, { pay: usdc, swapping: true, balance: 90_000_000n, spendable: 90_000_000n })],
    ["the coin itself, sold", market, { ...sell, amount: 1_000_000n }, funds(null, { pay: { symbol: "JOEY", decimals: 6 }, balance: sell.amount, spendable: sell.amount })],
  ];
  for (const [name, on, draft, held] of cases) {
    const offered = limitBlock(on, draft, held);
    const named = /^Use ([\d.,]+)\u00a0\w+ \(\$5 minimum\)$/.exec(offered?.reason ?? "")?.[1] ?? "";
    assert.deepEqual(parseTradeAmount(named, held.pay.decimals), { ok: true, atomic: offered!.fix }, `${name}: it fills in what it says, to the last digit`);
    assert.equal(limitBlock(on, { ...draft, amount: offered!.fix! }, held), null, `${name}: the offered amount places`);
    assert.equal(limitBlock(on, { ...draft, amount: (offered!.fix! * 95n) / 100n }, held)?.fix, offered!.fix, `${name}: it is about the least`);
    const short = limitBlock(on, draft, { ...held, balance: draft.amount, spendable: draft.amount });
    assert.deepEqual([short?.reason, short?.fix], [`Not enough ${held.pay.symbol} for the $5 minimum`, undefined], name);
    assert.equal(limitBlock(on, draft, { ...held, balance: null, spendable: null })?.reason, "Enter at least $5", `${name}: balance still read`);
  }
  // The offer is a little over $5: a wallet that holds $5.02 places with all of it, never "not enough".
  const nearly = funds(null, { pay: usdc, balance: 5_020_000n, spendable: 5_020_000n });
  assert.equal(limitBlock(usdcMarket, { ...buy, amount: 1_000_000n }, nearly)?.fix, 5_020_000n);
  // 8.937123456 SUI can go: four figures of it are over $5 too, and read better.
  const all = limitBlock(market, { ...buy, amount: SUI }, funds(9_017_123_456n));
  assert.deepEqual([all?.reason, all?.fix], ["Use 8.937\u00a0SUI ($5 minimum)", 8_937_000_000n]);
  assert.equal(limitBlock({ ...market, quoteUsd: 340 }, { ...buy, amount: 1_000_000n }, funds(SUI))?.reason, "Use 0.0149\u00a0SUI ($5 minimum)");
  // 5.05 ÷ 0.56 = 9.017…: three figures, rounded up.
  assert.equal(minimumPay(market, "buy", funds(50n * SUI)), 9_020_000_000n);
  assert.equal(minimumPay({ ...market, quoteUsd: null }, "buy", funds(50n * SUI)), null);
});

test("SUI keeps its gas back: one press takes the amount down to what can go", () => {
  const held = funds(20n * SUI);
  const over = limitBlock(market, { ...buy, amount: 20n * SUI }, held);
  assert.equal(over?.reason, "Use 19.92\u00a0SUI, keep the rest for gas");
  assert.equal(limitBlock(market, { ...buy, amount: over!.fix! }, held), null);
  assert.equal(limitBlock(market, { ...buy, amount: 21n * SUI }, held)?.reason, "Not enough SUI");
  assert.equal(dcaBlock({ ...market, quoteUsd: null }, { ...dca, amount: 10_000_000n }, funds(20_000_000n))?.reason, "Not enough SUI for gas");
});

test("a fix never leads to a second refusal: what gas leaves is checked against the minimum first", () => {
  const nine = funds(9n * SUI);
  const { reason, fix } = limitBlock(market, { ...buy, amount: 9n * SUI }, nine)!;
  assert.deepEqual([reason, fix], ["Not enough SUI for the $5 minimum and gas", undefined], "8.92 SUI is $4.99");
  assert.equal(limitBlock(market, { ...buy, amount: SUI }, nine)?.reason, reason, "the same wallet, the same answer");
});

test("DCA splits the total into equal parts and bounds each part by the cap limit", () => {
  const request = dcaRequest(market, { side: "buy", amount: 10n * SUI + 3n, trades: 5, everyMs: 3_600_000, limit: 27_400 }, wallet, null);
  assert.equal(request.coinPerTradeAmount, 2n * SUI);
  assert.equal(request.allocateCoinAmount, 10n * SUI);
  // Above $27.4K each 2 SUI buys fewer than 2 ÷ 0.000001 tokens: that is the floor.
  assert.equal(request.strategy?.minPrice, 2_000_000n * 1_000_000n);
  assert.equal(dcaBlock(market, { ...dca, limit: 9_000 }, funds(null))?.reason, "Set the limit above $13.7K");
});

test("a DCA runs as often as every minute, in the counts Aftermath's contract takes", () => {
  const asks = (over: Partial<typeof dca>) => dcaBlock(market, { ...dca, ...over }, funds(null))?.reason ?? null;
  assert.equal(asks({ everyMs: 60_000 }), null);
  assert.equal(asks({ everyMs: 0 }), "Set how often to buy");
  assert.equal(asks({ trades: 255, amount: 102n * SUI }), null);
  assert.equal(asks({ everyMs: Number.NaN }), "Time between buys needs a whole number");
  assert.equal(asks({ everyMs: 400 * 86_400_000 }), "Set a year or less");
  for (const trades of [0, 1, 256, Number.NaN]) assert.equal(asks({ trades }), "Set 2 to 255 buys");
  assert.equal(asks({ amount: 4n }), "Each buy is too small");
});

test("a count or a length of time is never read as another number", () => {
  for (const [text, value] of [["", 0], ["7", 7], ["1440", 1440], ["1.5", Number.NaN], ["1,5", Number.NaN], ["-3", Number.NaN], ["1e3", Number.NaN], ["1 5", Number.NaN], [" 7 ", 7], ["0000001440", 1440]] as const) assert.equal(wholeNumber(text), value, text);
  assert.equal(keeperSui(Number.NaN), keeperSui(1));
  assert.equal(keeperSui(999_999_999), keeperSui(1), "a count no DCA can have costs nothing it names");
});

test("a DCA limit is rounded against the trade, never past the cap that was typed", () => {
  // Each sell of 1,000.001 JOEY must bring 250,000.25 MIST at $6,850: a floor of 250,000 would sell below it.
  const sells = dcaRequest(market, { side: "sell", amount: 2_000_002_000n, trades: 2, everyMs: 60_000, limit: 6_850 }, wallet, null);
  assert.equal(sells.strategy?.minPrice, 250_001n);
  // Each buy with 0.0000001 SUI must get 0.09999635 JOEY at $27,401.
  const buys = dcaRequest(market, { side: "buy", amount: 200n, trades: 2, everyMs: 60_000, limit: 27_401 }, wallet, null);
  assert.equal(buys.strategy?.minPrice, 99_997n);
  // Astra, 2026-12-23: 1,000 SUI a buy at $27.4K lost an atom of its 1,000,000,000 JOEY to a float.
  const large = dcaRequest(market, { side: "buy", amount: 2_000n * SUI, trades: 2, everyMs: 60_000, limit: 27_400 }, wallet, null);
  assert.equal(large.strategy?.minPrice, 1_000_000_000_000_000n);
  assert.equal(dcaRequest(market, { side: "buy", amount: 2_000n * SUI + 2n, trades: 2, everyMs: 60_000, limit: 27_400 }, wallet, null).strategy?.minPrice, 1_000_000_000_001_000n);
  // A floor past what the contract's own figure holds is refused, never wrapped.
  const vast = { side: "buy" as const, amount: 2n * 10n ** 17n, trades: 2, everyMs: 60_000, limit: 27_400, limitOn: true };
  assert.ok(vast.amount > dcaMost(market, vast));
  assert.equal(dcaBlock(market, vast, funds(10n ** 18n))?.reason, "Enter a smaller amount");
  // 0.006 JOEY a sell brings 1.5 MIST: neither 1 nor 2 holds the cap, so nothing goes.
  const tiny = funds(null, { pay: { symbol: "JOEY", decimals: 6 }, balance: 12_000n, spendable: 12_000n });
  assert.equal(dcaBlock(market, { side: "sell", amount: 12_000n, trades: 2, everyMs: 60_000, limit: 6_850, limitOn: true }, tiny)?.reason, "Each sell is too small");
});

test("a DCA limit typed as a percent holds to the last atom, however its cap in dollars rounds", () => {
  const vast = { trades: 2, everyMs: 60_000 };
  // Astra, 2026-12-23: +10% of $13,700 is 15,070.000000000002 to a float, and two atoms of 20,000,000,000 JOEY went missing.
  const buys = { ...vast, side: "buy" as const, amount: 22_000n * SUI, limit: capAway(13_700, "sell", "10") };
  assert.equal(dcaRequest(market, { ...buys, limitPercent: "10" }, wallet, null).strategy?.minPrice, 20_000_000_000_000_000n);
  const sells = { ...vast, side: "sell" as const, amount: 4n * 10n ** 18n, limit: capAway(13_700, "buy", "17.5") };
  assert.equal(dcaRequest(market, { ...sells, limitPercent: "17.5" }, wallet, null).strategy?.minPrice, 825_000_000_000_000n);
  assert.equal(dcaRequest(market, { ...buys, limit: 15_070 }, wallet, null).strategy?.minPrice, 20_000_000_000_000_000n, "a typed cap was always exact");
});

test("a DCA spends no more than its limit can be written for", () => {
  // $500 a coin of nine decimals at $0.00000005, two buys under $1,000: Astra's case of 2026-12-23.
  const cheap: OrderMarket = { ...usdcMarket, decimals: 9, cap: 500, quotePerToken: 0.00000005 };
  const draft = { side: "buy" as const, trades: 2, everyMs: 60_000, limit: 1_000, limitOn: true };
  const most = dcaMost(cheap, { ...draft, amount: 0n });
  assert.ok(most > 3_663_000_000n && most < 3_700_000_000n, "the least a swap brings passes, what it is quoted for does not");
  const held = funds(null, { pay: { symbol: "SUI", decimals: 9, price: 1 }, swapping: true, balance: 10n ** 15n, spendable: 10n ** 15n });
  assert.equal(dcaBlock(cheap, { ...draft, amount: 3_712n * SUI }, held)?.reason, "Enter a smaller amount");
  assert.equal(dcaBlock(cheap, { ...draft, amount: 3_600n * SUI }, held), null);
  const full = dcaRequest(cheap, { ...draft, amount: most }, wallet, null);
  assert.ok(full.strategy!.minPrice <= full.strategy!.maxPrice, "all of it still fits");
  assert.equal(dcaMost(cheap, { ...draft, amount: 0n, limit: null }), 2n ** 64n - 1n, "without a limit, any amount a coin can hold");
});

test("a swap refused for too little names the amount that would do", () => {
  const usdc = { symbol: "USDC", decimals: 6, price: 1 };
  const held = funds(null, { pay: usdc, swapping: true, balance: 90_000_000n, spendable: 90_000_000n });
  // 5 USDC falls short; from 5.2468 on it does not.
  const places = (amount: bigint) => amount >= 5_246_800n;
  const offer = (spendable: bigint) => {
    const block = swapShortBlock(5_000_000n, { ...held, balance: spendable, spendable }, places);
    return [block?.reason, block?.fix];
  };
  assert.deepEqual(offer(90_000_000n), ["Use 5.28\u00a0USDC ($5 minimum)", 5_280_000n], "half a percent over, in three figures");
  // Astra, 2026-12-23: a wallet with enough was told it had not, as the padded 5.28 was more than it held.
  assert.deepEqual(offer(5_260_123n), ["Use 5.26\u00a0USDC ($5 minimum)", 5_260_000n], "all it has still does");
  assert.deepEqual(offer(5_100_000n), ["Not enough USDC for the $5 minimum and gas", undefined]);
  assert.equal(swapShortBlock(5_000_000n, held, () => false), null, "no amount would do: nothing to offer");
});

test("a DCA limit too small to hold blocks the order; it never leaves the request without it", () => {
  // 1 JOEY over 255 sells: each brings under one atom of SUI at the floor.
  const draft = { side: "sell" as const, amount: 1_000_000n, trades: 255, everyMs: 60_000, limit: 6_850, limitOn: true };
  const held = funds(null, { pay: { symbol: "JOEY", decimals: 6 }, balance: 5_000_000n, spendable: 5_000_000n });
  assert.equal(dcaBlock(market, draft, held)?.reason, "Each sell is too small");
  assert.equal(dcaBlock(market, { ...draft, limit: null, limitOn: false }, held)?.reason, "Not enough JOEY for $0.10 a sell");
  const enough = { ...draft, amount: 102_000_000_000_000n };
  assert.equal(dcaBlock(market, enough, { ...held, balance: enough.amount, spendable: enough.amount }), null);
  assert.ok(dcaRequest(market, enough, wallet, null).strategy, "a limit that passes is in the request");
});

test("each trade of a DCA is worth at least $0.10, on both sides, once its price is known", () => {
  const says = (side: "buy" | "sell", amount: bigint, on = market) => {
    const held = side === "buy" ? funds(20n * SUI) : funds(null, { pay: { symbol: "JOEY", decimals: 6 }, balance: sell.amount, spendable: sell.amount });
    return dcaBlock(on, { ...dca, side, amount }, held)?.reason ?? null;
  };
  // Five trades of $0.10 are 0.892857… SUI at $0.56, or 1,785,714.3 JOEY.
  assert.deepEqual([says("buy", 890_000_000n), says("buy", 895_000_000n)], ["Each buy needs at least $0.10", null]);
  assert.deepEqual([says("sell", 1_785_000_000_000n), says("sell", 1_786_000_000_000n)], ["Each sell needs at least $0.10", null]);
  assert.equal(says("buy", 1_000_000n, { ...market, quoteUsd: null }), null, "no price, no claim");
});

// Astra, 2026-12-31: nine of a coin without decimals over five sells sold five of them, and nothing said so.
test("a DCA spends the whole total it shows: one that does not split evenly offers the one that does", () => {
  const whole = { ...market, decimals: 0 };
  const held = funds(null, { pay: { symbol: "JOEY", decimals: 0 }, balance: 10n ** 12n, spendable: 10n ** 12n });
  const draft = { ...dca, side: "sell" as const, amount: 1_000_000_004n };
  const block = dcaBlock(whole, draft, held);
  assert.deepEqual([block?.reason, block?.fix], ["Use 1,000,000,000\u00a0JOEY for 5 equal sells", 1_000_000_000n]);
  assert.equal(dcaBlock(whole, { ...draft, amount: block!.fix! }, held), null, "one press settles it");
  assert.equal(dcaBlock(market, { ...dca, amount: SUI + 1n }, funds(20n * SUI))?.fix, SUI, "an atom counts too");
  // Every total that may go is allocated to the last atom.
  for (let atoms = 60_000_000n; atoms < 60_000_020n; atoms += 1n) for (const trades of [2, 3, 7, 255]) {
    const next = { ...dca, trades, amount: atoms * 1_000n + atoms % 11n };
    const says = dcaBlock(market, next, funds(200n * SUI));
    assert.equal(says === null, next.amount % BigInt(trades) === 0n);
    const amount = says?.fix ?? next.amount;
    assert.equal(dcaRequest(market, { ...next, amount }, wallet, null).allocateCoinAmount, amount);
  }
  for (const trades of [0, Number.NaN, Number.POSITIVE_INFINITY, 256]) assert.equal(evenSplit(9n, trades), 9n);
  // What it offers for want of gas splits evenly too.
  const short = dcaBlock(market, { ...dca, trades: 7, amount: 3n * SUI }, funds(3n * SUI, { keeper: keeperSui(7) }));
  assert.ok(short?.fix && short.reason.endsWith("keep the rest for gas"));
  assert.equal(short.fix % 7n, 0n);
});

test("a wallet too small for its DCA says so whatever is typed, never to enter more", () => {
  // Five buys keep 0.28 SUI back: 1 SUI leaves 0.72, $0.08 a buy at $0.56, where all of it would be $0.11.
  const says = (held: bigint, amount: bigint) => dcaBlock(market, { ...dca, amount }, funds(held, { keeper: keeperSui(5) }))?.reason ?? null;
  for (const amount of [SUI, SUI / 2n]) assert.equal(says(SUI, amount), "Not enough SUI for $0.10 a buy and gas");
  assert.equal(says(800_000_000n, SUI / 2n), "Not enough SUI for $0.10 a buy", "$0.09 a buy with all of it");
  assert.equal(says(1_300_000_000n, 1_300_000_000n), "Use 1.02\u00a0SUI, keep the rest for gas", "$0.11 a buy after gas");
  const none = funds(null, { pay: { symbol: "SUI", decimals: 9, price: 0.56 }, swapping: true, balance: 0n, spendable: 0n });
  assert.equal(dcaBlock(usdcMarket, { ...dca, amount: SUI / 10n }, none)?.reason, "Not enough SUI for $0.10 a buy", "none of the coin that is swapped first");
});

test("an order that spends no SUI still needs SUI for its gas, and says so before the press", () => {
  const paid = (sui: bigint | null) => funds(null, { pay: { symbol: "USDC", decimals: 6, price: 1 }, balance: 90_000_000n, spendable: 90_000_000n, sui });
  assert.equal(limitBlock(usdcMarket, { ...buy, amount: 10_000_000n }, paid(79_999_999n))?.reason, "You need 0.08\u00a0SUI for gas");
  assert.equal(limitBlock(usdcMarket, { ...buy, amount: 10_000_000n }, paid(80_000_000n)), null);
  assert.equal(dcaBlock(usdcMarket, { ...dca, amount: 10_000_000n }, { ...paid(279_999_999n), keeper: keeperSui(5) })?.reason, "You need 0.28\u00a0SUI for gas");
  assert.equal(limitBlock(usdcMarket, { ...buy, amount: 10_000_000n }, paid(null)), null, "a balance nobody could read refuses nothing");
  // First of all: an amount the button fills in would only lead to this.
  assert.equal(limitBlock(usdcMarket, { ...buy, amount: 1_000_000n }, paid(0n))?.reason, "You need 0.08\u00a0SUI for gas");
  assert.equal(dcaBlock(usdcMarket, { ...dca, amount: 100_000n }, paid(0n))?.reason, "You need 0.08\u00a0SUI for gas");
});

test("a swap into SUI pays the order's gas, never its own fee", () => {
  const paid = (sui: bigint) => funds(null, { pay: { symbol: "USDC", decimals: 6, price: 1 }, swapping: true, balance: 90_000_000n, spendable: 90_000_000n, sui });
  assert.equal(limitBlock(market, { ...buy, amount: 10_000_000n }, paid(19_999_999n))?.reason, "You need 0.02\u00a0SUI for gas");
  assert.equal(limitBlock(market, { ...buy, amount: 10_000_000n }, paid(20_000_000n)), null);
  assert.equal(dcaBlock(market, { ...dca, amount: 10_000_000n }, paid(0n))?.reason, "You need 0.02\u00a0SUI for gas");
});

test("what a swap brings must place the order: $5 for a limit, an atom a trade for a DCA", () => {
  assert.equal(limitFunded(usdcMarket, "buy", 4_900_000n), false);
  assert.equal(limitFunded(usdcMarket, "buy", 5_000_000n), true);
  assert.equal(limitFunded({ ...usdcMarket, quoteUsd: null }, "buy", 0n), false);
  assert.equal(dcaFunded(usdcMarket, { ...dca, trades: 255 }, 254n), false);
  assert.equal(dcaFunded(usdcMarket, { ...dca, trades: 255 }, 255n), true);
});

test("an amount no transaction can carry says so; a number still being typed does not", () => {
  const says = (text: string) => typedAmountBlock(text, parseTradeAmount(text, 6), 6)?.reason ?? null;
  assert.equal(says("1.0000001"), "Use at most 6 decimals");
  assert.equal(says("99999999999999999999"), "Enter a smaller amount");
  assert.equal(says("-10"), "Enter an amount above zero");
  assert.equal(says("ten"), "Enter a plain number, like 12.5");
  for (const text of ["", "0", ".", "1.5", "1,000"]) assert.equal(says(text), null, text);
  assert.deepEqual(typedAmountBlock("1.", parseTradeAmount("1.", 6), 6), { reason: "Finish the amount", field: "amount" }, "not a mistake");
});

test("typed market caps accept suffixes", () => {
  assert.equal(parseCap("20k"), 20_000);
  assert.equal(parseCap("$1.5M"), 1_500_000);
  assert.equal(parseCap("1,500,000"), 1_500_000);
  for (const odd of ["abc", "1,2,3m", "1,5", "1 500", "1e6", "-5", " 1,500"]) assert.equal(parseCap(odd), null, odd);
  for (const odd of ["1e1", "0x10", "1,0", "1.2.3", " ", "-5"]) assert.equal(capAway(100, "sell", odd), null, odd);
});

test("a switched-on stop loss or DCA limit with no cap blocks the order instead of dropping it", () => {
  assert.equal(limitBlock(market, { ...sell, stopOn: true }, funds(null))?.reason, "Set a stop loss");
  assert.equal(dcaBlock(market, { ...dca, limitOn: true }, funds(null))?.reason, "Set a market cap limit");
});

test("only Aftermath's order calls may be signed", () => {
  const call = (move: (typeof ORDER_CALLS)["limit"][number]) => ({ $kind: "MoveCall", MoveCall: move });
  const redeem = call({ package: `0x${"2".padStart(64, "0")}`, module: "coin", function: "redeem_funds" });
  assert.equal(unexpectedCommand("limit", [redeem, redeem, call(ORDER_CALLS.limit[1]!)]), null);
  assert.equal(unexpectedCommand("dca", [redeem, call(ORDER_CALLS.dca[1]!)]), null);
  assert.match(unexpectedCommand("dca", [redeem, call(ORDER_CALLS.limit[1]!)])!, /create_order_with_integrator_fee/);
  assert.equal(unexpectedCommand("limit", [redeem, { $kind: "TransferObjects" }]), "TransferObjects");
});

test("a buy in SUI keeps the keeper's gas and the network fee back; a sell keeps nothing", () => {
  const balance = 5n * SUI;
  assert.equal(orderSpendable("buy", balance, 20_000_000n), balance - 20_000_000n - 30_000_000n);
  assert.equal(orderSpendable("sell", balance, 20_000_000n), balance);
  assert.equal(orderSpendable("buy", 10_000_000n, 20_000_000n), 0n);
});

test("an order pays with the person's pick, else the routed default, else its own quote coin", () => {
  const view = (coinType: string, symbol: string): WalletCoinView => ({ key: coinType, coinType, symbol, name: symbol, decimals: 9, atoms: 1n, amount: 0, price: 1, value: null, iconUrl: null, round: true, presale: null });
  const usdc = view("0x" + "c".repeat(64) + "::usdc::USDC", "USDC");
  const own = view("0x2::sui::SUI", "SUI");
  assert.equal(orderPayChoice(market.quoteType, null, null), null);
  assert.equal(orderPayChoice(market.quoteType, null, usdc), usdc);
  assert.equal(orderPayChoice(market.quoteType, own, usdc), null, "picking the quote coin pays it, over the default");
});

test("a placed order's toast states the swap that funded it", () => {
  const paid = routedPaidText({ atoms: 25n * SUI, decimals: 9, symbol: "SUI" }, { atoms: 50_120_000n, decimals: 6, symbol: "USDC" });
  assert.equal(placedSub({ symbol: "SUI", decimals: 9 }, 25n * SUI, 50_120_000n, usdcMarket, 50_120_000n, keeperSui(1)), `Paid ${paid}. It shows under Your orders.`);
  assert.match(paid, /SUI → 50\.12\u00a0USDC$/);
  assert.equal(placedSub({ symbol: "USDC", decimals: 6 }, 50_000_000n, null, usdcMarket, 50_000_000n, keeperSui(1)), "It shows under Your orders.");
});

test("a swap into SUI places what is left after the keeper's gas and the network fee", () => {
  const keeper = 20_000_000n;
  assert.equal(swappedOrderAmount(market, SUI, keeper), SUI - keeper - 30_000_000n);
  assert.equal(swappedOrderAmount(market, 40_000_000n, keeper), 0n);
  assert.equal(swappedOrderAmount(usdcMarket, 5_000_000n, keeper), 5_000_000n, "another quote coin keeps all of it");
});

test("a swapped order is judged on the least it brings, and shows what it should bring", () => {
  const usdc = { symbol: "USDC", decimals: 6, price: 1 };
  const held = funds(null, { pay: usdc, swapping: true, balance: 90_000_000n, spendable: 90_000_000n });
  // $5 of USDC at SUI $0.56: about 8.93 SUI, at least 8.81 SUI after 1% slippage and Blast's 0.3%, $4.88 after the swap's own gas and the order's 0.08 SUI.
  assert.equal(swapFloor(5_000_000n, usdc, market, 30), 8_812_499_999n);
  assert.equal(limitBlock(market, { ...buy, amount: 5_000_000n }, held)?.reason, "Use 5.18\u00a0USDC ($5 minimum)");
  assert.equal(limitBlock(market, { ...buy, amount: 6_000_000n }, held), null);
  const spend = swappedSpend(market, 6_000_000n, held)!;
  assert.ok(spend > swapFloor(6_000_000n, usdc, market, 30)! - 100_000_000n && spend < swapEstimate(6_000_000n, usdc, market)!);
  assert.ok(limitReceive(market, "buy", spend, buy.target)! > 0n, "the ticket says what the order gets, never a dash");
  assert.equal(dcaBlock(market, { ...dca, amount: 4_000_000n }, held), null, "$4 in five trades is under a limit order's minimum, and enough here");
  assert.equal(dcaBlock(market, { ...dca, amount: 40_000n }, held)?.reason, "Enter more: 0.1\u00a0SUI goes to gas", "the ticket's own network and fill fees, the swap's included");
});

test("a coin without a price cannot be swapped into an order that needs one", () => {
  const deep = funds(null, { pay: { symbol: "DEEP", decimals: 6, price: null }, swapping: true, balance: 90_000_000n, spendable: 90_000_000n });
  const reason = "No price for DEEP: pay with another coin";
  const blocked = dcaBlock(market, { ...dca, amount: 5_000_000n }, deep);
  assert.deepEqual([blocked?.reason, blocked?.field], [reason, "coin"], "a press leads to the coin, not to the amount");
  assert.equal(limitBlock(usdcMarket, { ...buy, amount: 5_000_000n }, deep)?.reason, reason, "a limit order cannot check its minimum");
  assert.equal(dcaBlock(usdcMarket, { ...dca, amount: 5_000_000n }, deep), null, "a DCA into another quote coin has nothing to check");
});

test("the placed toast says what of a swap went into the order, what pays the gas and what stays in the wallet", () => {
  const swapped = 12n * SUI;
  const gas = 80_000_000n;
  const usdc = { symbol: "USDC", decimals: 6 };
  const sui = (atoms: bigint) => amountWithSymbol(atoms, 9, "SUI");
  const paid = routedPaidText({ atoms: 25_000_000n, ...usdc }, { atoms: swapped, decimals: 9, symbol: "SUI" });
  assert.equal(
    placedSub(usdc, 25_000_000n, swapped, market, swapped - gas, 50_000_000n),
    `Paid ${paid}; ${sui(swapped - gas)} went into the order, ${sui(gas)} kept for gas. It shows under Your orders.`,
  );
  // Astra, 2026-12-23: what the swap brought beyond the most an order can hold was called gas.
  assert.equal(
    placedSub(usdc, 25_000_000n, swapped, market, 11n * SUI, 50_000_000n),
    `Paid ${paid}; ${sui(11n * SUI)} went into the order, ${sui(gas)} kept for gas, ${sui(SUI - gas)} stays in your wallet. It shows under Your orders.`,
  );
  assert.match(placedSub({ symbol: "SUI", decimals: 9 }, SUI, 3_700_000_000n, usdcMarket, 3_689_350_000n, 50_000_000n), /3,689\.35.USDC went into the order, 10\.65.USDC stays in your wallet\. It/, "no gas is paid in USDC");
  // 1.235 SUI shared by three buys is 1.234999998: the toast rounds what went in, and says nothing of the two atoms left.
  const thirds = dcaRequest(market, { ...dca, trades: 3, amount: 1_235_000_000n }, wallet, null).allocateCoinAmount;
  assert.match(placedSub(usdc, 700_000n, 1_415_000_000n, market, thirds, 150_000_000n), /; 1\.23.SUI went into the order, 0\.18.SUI kept for gas\. It/);
});

test("a DCA sends each trade to the chosen Sui address, otherwise uses Aftermath's owner default", () => {
  const draft = { side: "buy", amount: 10n * SUI, trades: 5, everyMs: 3600000, limit: null } as const;
  const customRecipient = "0x" + "ab".repeat(32);
  assert.equal(dcaRequest(market, draft, "owner", null).customRecipient, undefined);
  assert.equal(dcaRequest(market, { ...draft, customRecipient }, "owner", null).customRecipient, customRecipient);
  assert.equal(dcaBlock(market, { ...draft, customRecipient }, funds(null)), null);
  for (const [bad, reason] of [["", "Enter an address"], ["0xabc", "61 characters missing"], [customRecipient.slice(0, -1), "1 character missing"],
    ["0x" + "0".repeat(64), "Not a wallet"], ["0x" + "z".repeat(64), "Not a Sui address"]] as const) {
    const block = dcaBlock(market, { ...draft, customRecipient: bad }, funds(null));
    assert.deepEqual([block?.field, block?.reason], ["recipient", reason], bad);
  }
});

// Astra, 2026-12-30: a limit order that swapped into SUI first said 0.08 SUI and kept 0.1 back.
test("what the ticket calls the network fee is what an order that swaps into SUI keeps back", () => {
  for (const keeper of [keeperSui(1), keeperSui(5)]) {
    const paid = funds(null, { pay: { symbol: "USDC", decimals: 6, price: 1 }, swapping: true, balance: 90_000_000n, spendable: 90_000_000n, keeper, feeBps: 0 });
    const brings = swapEstimate(20_000_000n, paid.pay, market)!;
    assert.equal(brings - swappedSpend(market, 20_000_000n, paid)!, keeper + orderNetworkFee(market, true));
  }
  assert.deepEqual([orderNetworkFee(market, true), orderNetworkFee(market, false), orderNetworkFee(usdcMarket, true)], [50_000_000n, 30_000_000n, 30_000_000n]);
});
