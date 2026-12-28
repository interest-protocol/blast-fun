import assert from "node:assert/strict";
import test from "node:test";

import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { blankLaunchDraft, type LaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { publishRequestOf } from "@blast/server/modules/social/launch/route.ts";
import {
  assertRoutingCurrent,
  launchDirectCreationFee,
  launchPaymentQuoteIds,
  launchSpendNeeds,
  launchSpendSui,
  openLaunchRouting,
  routedCoins,
  routesSui,
  routingExpiresAtMs,
  type LaunchPaymentQuoteIds,
  type LaunchRouting,
} from "@blast/server/modules/social/launch/routed-payment.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { sealTradeQuote, tradeQuoteKey, type SealedTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";
import { pricedOverEarlierPackage } from "../../../../test/fixtures/modules/social/trades/aftermath-fixtures.ts";
import { TEST_BLAST_FEE } from "../../../../test/fixtures/modules/social/trades/fixtures.ts";

const KEY = tradeQuoteKey("launch-routed-payment-test-pepper-0123456789");
const ACCOUNT = "00000000-0000-4000-8000-000000000001";
const CREATOR = normalizeSuiAddress("0xc1");
const NOW = 1_800_000_000_000;
const SUI = normalizeStructTag(CREATE_SUI_QUOTE_TYPE);
const USDC = normalizeStructTag(CREATE_QUOTE_TYPE);
const WAL = normalizeStructTag(`0x${"a".repeat(64)}::wal::WAL`);
const FEE = 2_000_000_000n;
/** 100 of the quote coin: SUI and USDC have 9 and 6 decimals. */
const SUI_BUY = 100_000_000_000n;
const USDC_BUY = 100_000_000n;
const ROUTER: TradeRouter = { fee: TEST_BLAST_FEE, findRoute: async () => assert.fail("no route is asked for"), appendSwap: async () => assert.fail("nothing is built") };

const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50,
  protocol_meme_bps: 250, protocol_quote_bps: 150, creation_fee: String(FEE),
  protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]], [CREATE_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};
const FREE: LaunchRules = { ...RULES, creation_fee: "0" };
const draft = (change: Partial<LaunchDraft> = {}): LaunchDraft => ({
  ...blankLaunchDraft(CREATE_SUI_QUOTE_TYPE), virtual_quote: 1_694, graduation_target: 4_800,
  name: "Pip", symbol: "PIP", description: "The smallest seed on Sui.", first_buy: 100, ...change,
});
const USDC_DRAFT = draft({ quote_type: CREATE_QUOTE_TYPE });

function sealed(change: Partial<SealedTradeQuote> = {}): SealedTradeQuote {
  const amountIn = change.amountIn ?? 5_000_000_000n;
  return {
    accountId: ACCOUNT, sender: CREATOR, side: "buy", inCoin: WAL, outCoin: USDC,
    amountIn, amountOut: USDC_BUY + 1_000n, minOut: USDC_BUY, slippageBps: 50, priceImpactBps: 10,
    blastFeeBps: TEST_BLAST_FEE.bps, issuedAtMs: NOW - 1_000, expiresAtMs: NOW + 19_000,
    route: { requestId: "r", amountIn, amountOut: USDC_BUY + 1_000n, paths: [], aggregatorPackage: `0x${"f".repeat(64)}`, deviationRatio: null, blastFee: 0n },
    ...change,
  };
}
const idOf = (change: Partial<SealedTradeQuote> = {}) => sealTradeQuote(KEY, sealed(change));

function open(ids: Partial<LaunchPaymentQuoteIds>, change: Partial<Parameters<typeof openLaunchRouting>[0]> = {}): LaunchRouting {
  return openLaunchRouting({
    ids: { fee: null, firstBuy: null, ...ids }, key: KEY, router: ROUTER, now: NOW, accountId: ACCOUNT,
    creator: CREATOR, blastWallet: CREATOR, draft: USDC_DRAFT, rules: RULES, ...change,
  });
}

function refusedWith(field: string, reason: string) {
  return (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_request" && error.extra.field === field && error.extra.reason === reason;
}

test("both legs open for the Blast wallet that created the launch, each swapping into the coin it pays", () => {
  const routing = open({ fee: idOf({ outCoin: SUI, minOut: FEE }), firstBuy: idOf({ inCoin: SUI }) });
  assert.equal(routing.fee?.outCoin, SUI);
  assert.equal(routing.firstBuy?.outCoin, USDC);
  assert.equal(routing.firstBuy?.inCoin, SUI);
  assert.equal(routingExpiresAtMs(routing), NOW + 19_000);
  assert.deepEqual([...routedCoins(routing)].sort(), [SUI, WAL].sort());
  // Either leg alone.
  assert.equal(open({ firstBuy: idOf() }).fee, null);
  assert.equal(open({ fee: idOf({ outCoin: SUI, minOut: FEE }) }).firstBuy, null);
});

test("a quote that is not this creator's, not current or not enough is refused, naming the field", async () => {
  const first = (change: Partial<SealedTradeQuote>, context: Partial<Parameters<typeof openLaunchRouting>[0]> = {}) => () => open({ firstBuy: idOf(change) }, context);
  assert.throws(first({ accountId: "00000000-0000-4000-8000-000000000002" }), refusedWith("first_buy_quote_id", "quote_not_yours"));
  assert.throws(first({ sender: normalizeSuiAddress("0xc2") }), refusedWith("first_buy_quote_id", "quote_not_yours"));
  assert.throws(first({ expiresAtMs: NOW }), refusedWith("first_buy_quote_id", "quote_expired"));
  // Another instance may seal a quote a moment ahead of this clock; more than 5 s ahead is not current.
  assert.equal(open({ firstBuy: idOf({ issuedAtMs: NOW + 5_000 }) }).firstBuy?.issuedAtMs, NOW + 5_000);
  assert.throws(first({ issuedAtMs: NOW + 5_001 }), refusedWith("first_buy_quote_id", "quote_expired"));
  assert.throws(first({ route: await pricedOverEarlierPackage(sealed().route) }), refusedWith("first_buy_quote_id", "quote_expired"));
  assert.throws(first({ blastFeeBps: 0 }), refusedWith("first_buy_quote_id", "quote_fee_changed"));
  assert.throws(first({ outCoin: SUI }), refusedWith("first_buy_quote_id", "quote_coin"));
  assert.throws(first({ inCoin: USDC }), refusedWith("first_buy_quote_id", "quote_coin"));
  assert.throws(first({ minOut: USDC_BUY - 1n }), refusedWith("first_buy_quote_id", "quote_short"));
  assert.throws(first({ amountIn: 5n, route: { ...sealed().route, amountIn: 6n } }), refusedWith("first_buy_quote_id", "quote_invalid"));
  // Edit a middle character: the last one can hold unused padding bits, so changing it may decode to the same bytes.
  const token = idOf();
  const middle = Math.floor(token.length / 2);
  const edited = `${token.slice(0, middle)}${token[middle] === "A" ? "B" : "A"}${token.slice(middle + 1)}`;
  assert.throws(() => open({ firstBuy: edited }), refusedWith("first_buy_quote_id", "quote_invalid"));
  assert.throws(() => open({ firstBuy: idOf() }, { key: tradeQuoteKey("another-pepper-that-is-at-least-32-chars") }), refusedWith("first_buy_quote_id", "quote_invalid"));
  // The fee leg pays SUI, and at least the creation fee.
  assert.throws(() => open({ fee: idOf({ outCoin: USDC, minOut: FEE }) }), refusedWith("fee_quote_id", "quote_coin"));
  assert.throws(() => open({ fee: idOf({ outCoin: SUI, minOut: FEE - 1n }) }), refusedWith("fee_quote_id", "quote_short"));
  // A short quote says by how much, in the coin it pays.
  assert.throws(first({ minOut: USDC_BUY - 1n }), (error: unknown) => error instanceof SocialRouteError &&
    error.extra.need_atoms === String(USDC_BUY) && error.extra.min_out_atoms === String(USDC_BUY - 1n));
});

test("a plan's quotes are checked again before it is stored", () => {
  const routing = open({ fee: idOf({ outCoin: SUI, minOut: FEE, expiresAtMs: NOW + 30_000 }), firstBuy: idOf() });
  assert.doesNotThrow(() => assertRoutingCurrent(routing, NOW + 18_999));
  assert.throws(() => assertRoutingCurrent(routing, NOW + 19_000), refusedWith("first_buy_quote_id", "quote_expired"));
  assert.throws(() => assertRoutingCurrent(routing, NOW + 30_000), refusedWith("fee_quote_id", "quote_expired"));
});

test("only the account's own Blast wallet may route a launch's payment", () => {
  // An external wallet of the account creating the launch, or an account without a Blast wallet.
  assert.throws(() => open({ firstBuy: idOf({ sender: normalizeSuiAddress("0xe7") }) }, { creator: normalizeSuiAddress("0xe7") }), refusedWith("creator", "blast_wallet_only"));
  assert.throws(() => open({ firstBuy: idOf() }, { blastWallet: null }), refusedWith("creator", "blast_wallet_only"));
});

test("a leg with nothing to pay takes no quote", () => {
  assert.throws(() => open({ fee: idOf({ outCoin: SUI, minOut: 1n }) }, { rules: FREE }), refusedWith("fee_quote_id", "nothing_to_pay"));
  assert.throws(() => open({ firstBuy: idOf() }, { draft: draft({ quote_type: CREATE_QUOTE_TYPE, first_buy: 0 }) }), refusedWith("first_buy_quote_id", "nothing_to_pay"));
});

test("with a SUI quote coin one quote pays the fee and the first buy, and a second one is refused", () => {
  const both = FEE + SUI_BUY;
  const routing = open({ firstBuy: idOf({ outCoin: SUI, minOut: both }) }, { draft: draft() });
  assert.equal(routing.firstBuy?.minOut, both);
  assert.throws(() => open({ firstBuy: idOf({ outCoin: SUI, minOut: both - 1n }) }, { draft: draft() }), refusedWith("first_buy_quote_id", "quote_short"));
  assert.throws(() => open({ fee: idOf({ outCoin: SUI, minOut: FEE }), firstBuy: idOf({ outCoin: SUI, minOut: both }) }, { draft: draft() }), refusedWith("fee_quote_id", "one_quote_for_sui"));
  assert.throws(() => open({ fee: idOf({ outCoin: SUI, minOut: both }) }, { draft: draft() }), refusedWith("fee_quote_id", "one_quote_for_sui"));
  // Without a first buy the fee is the only SUI amount, and its own field pays it.
  assert.equal(open({ fee: idOf({ outCoin: SUI, minOut: FEE }) }, { draft: draft({ first_buy: 0 }) }).fee?.minOut, FEE);
});

test("quote ids are taken on publish_coin and create_launch, never on register_currency or the post-quantum path", () => {
  const id = idOf();
  const base = { version: 1, creator: CREATOR };
  assert.deepEqual(publishRequestOf({ ...base, step: "create_launch", first_buy_quote_id: id }).quotes, { fee: null, firstBuy: id });
  assert.deepEqual(publishRequestOf({ ...base, step: "publish_coin", fee_quote_id: id }).quotes, { fee: id, firstBuy: null });
  assert.equal(publishRequestOf({ ...base, step: "create_launch" }).quotes, null);
  for (const field of ["fee_quote_id", "first_buy_quote_id"]) {
    assert.throws(() => publishRequestOf({ ...base, step: "register_currency", [field]: id }), (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_request" && error.extra.field === field, field);
  }
  assert.throws(() => publishRequestOf({ ...base, step: "post_quantum", post_quantum: { worker: CREATOR, fee_mist: "1" }, first_buy_quote_id: id }),
    (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_request");
  // Shape: a quote id is the sealed form, at most 3,000 characters.
  for (const bad of ["", "q2.abcdefghijklmnopqrstuvwxyz", `q1.${"a".repeat(2_998)}`, 7]) {
    assert.throws(() => launchPaymentQuoteIds({ fee_quote_id: bad }), (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_request");
  }
});

test("a routed leg is weighed in its quote's input, cumulatively per coin, and the SUI it spends counts toward gas", () => {
  // Without quotes the needs are what the route always weighed: the fee in SUI, then the buy on top in its coin.
  assert.deepEqual(launchSpendNeeds(USDC_DRAFT, RULES, null).map(({ coinType, amount, code }) => [coinType, amount, code]), [
    [SUI, FEE, "insufficient_gas"], [USDC, USDC_BUY, "insufficient_first_buy"],
  ]);
  assert.deepEqual(launchSpendNeeds(draft(), RULES, null).map(({ coinType, amount }) => [coinType, amount]), [[SUI, FEE], [SUI, FEE + SUI_BUY]]);
  assert.equal(launchSpendSui(draft(), RULES, null), FEE + SUI_BUY);

  // Both legs from WAL: the buy is weighed on top of the fee's WAL, and no SUI is spent at all.
  const fromWal = open({ fee: idOf({ outCoin: SUI, minOut: FEE, amountIn: 3n }), firstBuy: idOf({ amountIn: 4n }) });
  assert.deepEqual(launchSpendNeeds(USDC_DRAFT, RULES, fromWal).map(({ coinType, amount, code, routed }) => [coinType, amount, code, routed]), [
    [WAL, 3n, "insufficient_gas", true], [WAL, 7n, "insufficient_first_buy", true],
  ]);
  assert.equal(launchSpendSui(USDC_DRAFT, RULES, fromWal), 0n);

  // The buy routed from SUI beside the fee paid in SUI: both are SUI the wallet spends.
  const fromSui = open({ firstBuy: idOf({ inCoin: SUI, amountIn: 9n }) });
  assert.deepEqual(launchSpendNeeds(USDC_DRAFT, RULES, fromSui).map(({ coinType, amount }) => [coinType, amount]), [[SUI, FEE], [SUI, FEE + 9n]]);
  assert.equal(launchSpendSui(USDC_DRAFT, RULES, fromSui), FEE + 9n);

  // A SUI quote coin's one quote: only its input is spent, and it carries the first buy's code.
  const single = open({ firstBuy: idOf({ outCoin: SUI, minOut: FEE + SUI_BUY, amountIn: 11n }) }, { draft: draft() });
  assert.deepEqual(launchSpendNeeds(draft(), RULES, single).map(({ coinType, amount, code }) => [coinType, amount, code]), [[WAL, 11n, "insufficient_first_buy"]]);
  assert.equal(launchSpendSui(draft(), RULES, single), 0n);

  // The SUI the wallet pays of the creation fee itself, and whether a quote swaps SUI (the reserve rule).
  assert.equal(launchDirectCreationFee(USDC_DRAFT, RULES, null), FEE);
  assert.equal(launchDirectCreationFee(USDC_DRAFT, RULES, fromSui), FEE);
  assert.equal(launchDirectCreationFee(USDC_DRAFT, RULES, fromWal), 0n);
  assert.equal(launchDirectCreationFee(draft(), RULES, single), 0n);
  assert.deepEqual([routesSui(null), routesSui(fromWal), routesSui(fromSui)], [false, false, true]);
});
