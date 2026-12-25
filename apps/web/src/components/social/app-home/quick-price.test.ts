import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";
import type { SuiClientTypes } from "@mysten/sui/client";
import { fromBase64 } from "@mysten/sui/utils";

import { minimumOut } from "@blast/core/lib/bps.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import type { SocialTradeQuote, SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";

import { NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { batchWorld } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureTradeQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { boughtEvent, createTradeFixtureChain, soldEvent, tradeFixtureCurve, TRADE_LAUNCH_ID, TRADE_MEME_TYPE, type TradeFixtureState } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import type { Landed } from "../trade/batch-send.ts";
import type { TradeKit } from "../trade/trade-kit.ts";
import type { PricedPress } from "../trade/trade-rounds.ts";
import { heldBuy, type SellPlan } from "./portfolio/portfolio-model.ts";
import type { SellJob } from "./portfolio/use-portfolio-sales.tsx";
import { priceBuy, priceSale } from "./quick-price.ts";

const ADDRESS = fixtureWallet().address!;
const WAL = "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL";
/** Two sales of WAL as Cetus's router reported them on mainnet: for 1.60564 USDC (51tuksde…) and for 0.12740487 SUI (2SzScQ7M…). */
const FOR_USDC = "JDg2NTRmNmNmLTY5YjYtNDBhNi1iMTc2LWU0NzU3OWYwZWZiY0ozNTZhMjZlYjllMDEyYTY4OTU4MDgyMzQwZDRjNDExNmU3ZjU1NjE1Y2YyN2FmZmNmZjIwOWNmMGFlNTQ0ZjU5Ojp3YWw6OldBTExkYmEzNDY3MmUzMGNiMDY1YjFmOTNlM2FiNTUzMTg3NjhmZDZmZWY2NmMxNTk0MmM5ZjdjYjg0NmUyZjkwMGU3Ojp1c2RjOjpVU0RDSKNb7BIAAAAIgBgAAAAAABAnAAAAAAAASKNb7BIAAAAIgBgAAAAAAE9BGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const FOR_SUI = "JGZjMTBmMjQ1LTExZGQtNDEwNy05NmZmLWZmMzMxYzU5N2RmM0ozNTZhMjZlYjllMDEyYTY4OTU4MDgyMzQwZDRjNDExNmU3ZjU1NjE1Y2YyN2FmZmNmZjIwOWNmMGFlNTQ0ZjU5Ojp3YWw6OldBTEowMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAyOjpzdWk6OlNVSVzHHOEAAAAARguYBwAAAADQBwAAAAAAAFzHHOEAAAAARguYBwAAAADsJ5QHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ROUTER = "0xffd4058af7d6f6d66c335930cced8c91e38ec943e2392232aee27e8127e684e9";

const landed = (...events: unknown[]) => ({ digest: "D".repeat(44), checkpoint: "41", events }) as unknown as Landed;
const receipt = (bytes: string) => ({ packageId: ROUTER, module: "router", sender: ADDRESS, eventType: `${ROUTER}::router::ConfirmSwapEventV3`, bcs: fromBase64(bytes), json: null }) satisfies SuiClientTypes.Event;

type Answer = (request: SocialTradeQuoteRequest) => Partial<SocialTradeQuote>;

/** A kit whose quote service answers `answer`, and whose chain holds one coin on its curve, as `state` has it. */
function setup(t: TestContext, answer: Answer = () => ({}), state: Partial<TradeFixtureState> = {}, wallet = fixtureWallet()) {
  const asked: SocialTradeQuoteRequest[] = [];
  const told: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => { told.push(url); return Response.json({}); });
  const fixture = createTradeFixtureChain(state);
  const kit: TradeKit = {
    signedIn: true, signIn: () => undefined, wallet: async () => wallet,
    quote: async (request) => {
      asked.push(request);
      const quote = fixtureTradeQuote({ ...request, amount_in: request.amount_in ?? "1" }, { signedIn: true, nowMs: Date.now(), wallet });
      return { status: "ok", quote: { ...quote, quote_id: "sealed", expires_at_ms: Date.now() + 20_000, offer_refused: null, ...answer(request) } };
    },
    send: async () => assert.fail("a price sends nothing"),
    batch: async () => ({ ...batchWorld(ADDRESS).deps, client: () => fixture.client }),
  };
  return { kit, asked, told };
}

const CHAIN: SigningChainConfig = { network: "mainnet", baseUrl: "", manifest: NON_PRODUCTION_MANIFEST, mode: "production" };

const sale = (coin_type: string, atoms: bigint, payout: "sui" | "usdc", launchId?: string): SellJob => ({
  key: coin_type, owner: "owner", isCurrentViewer: () => true, coin: { coin_type, symbol: "WAL", decimals: 9, icon_url: null },
  ...(launchId ? { launchId } : {}), atoms, payout, slippageBps: 100, from: "1", show: () => undefined, toast: "press",
});

/** One tap on a coin for `amount`. With `held`, the pill knew the wallet had only that much. */
function buy(plan: SellPlan, coin_type: string, amount: string, pay: "sui" | "usdc", slippageBps = 100, held: Readonly<{ sui: string; usdc: string }> | null = null) {
  const coin = { coin_type, symbol: "TOAD", decimals: 9, icon_url: null, balance: "0", value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };
  return heldBuy(coin, plan, { amount, pay, slippageBps }, held)!;
}
const ON_CURVE = { route: "curve", launchId: TRADE_LAUNCH_ID } as const;

async function price(going: Promise<PricedPress | Readonly<{ end: unknown }>>): Promise<PricedPress> {
  const answer = await going;
  if ("end" in answer) assert.fail(JSON.stringify(answer.end));
  return answer;
}

/** The words a press ends with when it gets no price. */
async function refusal(going: Promise<PricedPress | Readonly<{ end: unknown }>>) {
  const answer = await going;
  assert.ok("end" in answer, "it was priced");
  return answer.end;
}

test("a pool sale asks for exactly what was pressed, and says what its own receipt brought in", async (t) => {
  const { kit, asked } = setup(t, () => ({ min_out: "1589583" }));
  const { ask, landed: said } = await price(priceSale(kit, sale(WAL, 81_274_839_880n, "usdc"), null));
  assert.deepEqual(asked, [{ in_coin: WAL, out_coin: USDC_COIN_TYPE, side: "sell", amount_in: "81274839880", slippage_bps: 100 }]);
  assert.deepEqual(ask, { trade: { kind: "quote", coin_type: WAL, quote_id: "sealed" }, inCoin: WAL, amountIn: 81_274_839_880n, outCoin: USDC_COIN_TYPE, minOut: 1_589_583n });
  assert.deepEqual(said!(landed(receipt(FOR_SUI), receipt(FOR_USDC))), { received: "1.6 USDC" });
  assert.deepEqual(said!(landed(receipt(FOR_SUI))), {}, "another sale's money is not its own");
  assert.deepEqual(said!(landed({ ...receipt(FOR_USDC), bcs: new Uint8Array([1]) })), {}, "a receipt it cannot read names no amount");
});

test("an offer for another trade, or one nobody can send, is never taken", async (t) => {
  const wrong: Partial<SocialTradeQuote>[] = [
    { out_coin: SUI_COIN_TYPE }, { in_coin: SUI_COIN_TYPE }, { side: "buy" }, { amount_in: "1" }, { slippage_bps: 500 },
    { quote_id: null }, { min_out: null }, { expires_at_ms: Date.now() - 1 },
  ];
  for (const change of wrong) {
    const { kit } = setup(t, () => change);
    assert.deepEqual(await refusal(priceSale(kit, sale(WAL, 150n, "usdc"), null)), { kind: "failed", message: "Nothing was sent. Try again." }, JSON.stringify(change));
    t.mock.restoreAll();
  }
  const { kit } = setup(t);
  const offline = { ...kit, quote: async () => { throw new TypeError("Failed to fetch"); } };
  assert.deepEqual(await refusal(priceSale(offline, sale(WAL, 150n, "usdc"), null)), { kind: "failed", message: "Nothing was sent. Try again." });
});

test("a coin with no market, and a wallet that is short, say so", async (t) => {
  for (const [answer, message] of [
    [{ quote_id: null, unavailable_reason: "no_pool" }, "No market for this trade yet. Nothing was sent."],
    [{ quote_id: null, offer_refused: "insufficient_balance" }, "Not enough WAL for this amount. Nothing was sent."],
  ] as const) {
    const { kit } = setup(t, () => answer);
    assert.deepEqual(await refusal(priceSale(kit, sale(WAL, 150n, "usdc"), null)), { kind: "failed", message });
    t.mock.restoreAll();
  }
});

test("a curve buy in the curve's own coin takes the curve's price less the slippage, and is measured once as this browser's", async (t) => {
  // Only a browser measures.
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  const { kit, asked, told } = setup(t);
  const { ask, paid, signed, landed: said } = await price(priceBuy(kit, buy(ON_CURVE, TRADE_MEME_TYPE, "10", "sui"), CHAIN));
  const preview = previewBuy(tradeFixtureCurve(), 10_000_000_000n);
  const minOut = minimumOut(preview.memeOutNet, 100n);
  assert.deepEqual(asked, [], "no quote service is asked");
  assert.deepEqual(ask, {
    trade: { kind: "curve_buy", coin_type: TRADE_MEME_TYPE, launch_id: TRADE_LAUNCH_ID, amount: "10000000000", min_out: minOut.toString() },
    inCoin: ask.inCoin, amountIn: 10_000_000_000n, outCoin: TRADE_MEME_TYPE, minOut,
  });
  assert.match(ask.inCoin, /^0x0*2::sui::SUI$/);
  assert.equal(paid, undefined);
  assert.deepEqual(told, []);
  signed!("D".repeat(44));
  assert.deepEqual(told, ["/api/launchpad/outcomes/commitments"]);
  assert.deepEqual(said!(landed(boughtEvent(ADDRESS, preview))), {}, "the amount pressed is right");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(told, ["/api/launchpad/outcomes/commitments", "/api/launchpad/outcomes"]);
});

test("a buy that fills the curve says what the curve kept", async (t) => {
  const { kit } = setup(t);
  const { landed: said } = await price(priceBuy(kit, buy(ON_CURVE, TRADE_MEME_TYPE, "15000", "sui"), CHAIN));
  // 11,000 SUI were left to raise, and the curve takes 1% of what it is paid.
  assert.equal(said!(landed(boughtEvent(ADDRESS, previewBuy(tradeFixtureCurve(), 15_000_000_000_000n)))).paid, "11,111\u00a0SUI");
});

test("a curve buy paid in another coin keeps the amount, and one slippage from end to end", async (t) => {
  const { kit, asked } = setup(t, () => ({ amount_out: "1000000000", min_out: "975000000" }));
  const { ask, landed: said } = await price(priceBuy(kit, buy(ON_CURVE, TRADE_MEME_TYPE, "4", "usdc", 500), CHAIN));
  const { out_coin, ...request } = asked[0]!;
  assert.match(out_coin, /^0x0*2::sui::SUI$/);
  assert.deepEqual(request, { in_coin: USDC_COIN_TYPE, side: "buy", amount_in: "4000000", slippage_bps: 250 });
  const minOut = minimumOut(previewBuy(tradeFixtureCurve(), 1_000_000_000n).memeOutNet, 500n);
  assert.deepEqual(ask, {
    trade: { kind: "curve_buy", coin_type: TRADE_MEME_TYPE, launch_id: TRADE_LAUNCH_ID, quote_id: "sealed", min_out: minOut.toString() },
    inCoin: USDC_COIN_TYPE, amountIn: 4_000_000n, outCoin: TRADE_MEME_TYPE, minOut,
  });
  assert.deepEqual(said!(landed(boughtEvent(ADDRESS, previewBuy(tradeFixtureCurve(), 1_000_000_000n)))), {});
  t.mock.restoreAll();
  const thin = setup(t, () => ({ amount_out: "1000000000", min_out: "900000000" }));
  assert.deepEqual(await refusal(priceBuy(thin.kit, buy(ON_CURVE, TRADE_MEME_TYPE, "4", "usdc", 500), CHAIN)), { kind: "failed", message: "Nothing was sent. Try again." }, "a swap that may bring too little for that floor");
});

test("a buy the Quick Buy coin cannot cover says what paid instead", async (t) => {
  const base = fixtureWallet();
  const wallet = { ...base, coins: base.coins!.map((coin) => coin.symbol === "SUI" ? { ...coin, atoms: "100000000" } : coin) };
  const short = { sui: "100000000", usdc: "860000000" };
  const router: Answer = (request) => request.amount_out === undefined ? {} : { amount_in: "10200000", amount_out: request.amount_out, min_out: "4000000001" };

  const pool = setup(t, router, {}, wallet);
  const bought = await price(priceBuy(pool.kit, buy({ route: "swap" }, WAL, "4", "sui", 200, short), null));
  assert.deepEqual([bought.paid, bought.ask.inCoin, bought.ask.amountIn], ["10.2\u00a0USDC", USDC_COIN_TYPE, 10_200_000n]);
  t.mock.restoreAll();

  const curve = setup(t, router, {}, wallet);
  const routed = await price(priceBuy(curve.kit, buy(ON_CURVE, TRADE_MEME_TYPE, "4", "sui", 200, short), CHAIN));
  assert.deepEqual([routed.paid, routed.ask.inCoin, routed.ask.amountIn, routed.ask.trade.kind], ["10.2\u00a0USDC → 4\u00a0SUI", USDC_COIN_TYPE, 10_200_000n, "curve_buy"]);
  t.mock.restoreAll();

  // The pill was older than the wallet: the Quick Buy coin pays after all.
  const full = setup(t, router);
  const direct = await price(priceBuy(full.kit, buy(ON_CURVE, TRADE_MEME_TYPE, "4", "sui", 200, short), CHAIN));
  assert.deepEqual([direct.paid, direct.ask.amountIn, full.asked.length], [undefined, 4_000_000_000n, 0]);
});

test("a curve that does not trade now says why, and one tap never trades another coin than the one pressed", async (t) => {
  const press = async (state: Partial<TradeFixtureState>, coin = TRADE_MEME_TYPE, chain: SigningChainConfig | null = CHAIN) => {
    const { kit } = setup(t, () => ({}), state);
    const end = await refusal(priceBuy(kit, buy(ON_CURVE, coin, "10", "sui"), chain));
    t.mock.restoreAll();
    return end;
  };
  assert.deepEqual(await press({ lifecycle: "OpeningRound" }), { kind: "failed", message: "Its opening round is still running." });
  assert.deepEqual(await press({ lifecycle: "MigrationReady" }), { kind: "failed", message: "It is moving from its curve to a pool. Try again in a moment." });
  assert.deepEqual(await press({}, WAL), { kind: "failed", message: "Nothing was sent. Try again." });
  assert.deepEqual(await press({}, TRADE_MEME_TYPE, null), { kind: "fallback" }, "curve trading is off here");
  const { kit } = setup(t);
  const signedOut = { ...kit, batch: async () => ({ refused: "Your account changed. Nothing was sent." }) };
  assert.deepEqual(await refusal(priceSale(signedOut, sale(TRADE_MEME_TYPE, 1n, "sui", TRADE_LAUNCH_ID), CHAIN)), { kind: "failed", message: "Your account changed. Nothing was sent." });
});

test("a curve sale's least comes from the curve, and from the router when it is paid in another coin", async (t) => {
  const atoms = 1_000_000_000_000_000n;
  const preview = previewSell(tradeFixtureCurve(), atoms, 200n);
  const { kit, asked } = setup(t, () => ({ amount_out: "20000000", quote_id: null, offer_refused: "insufficient_balance" }));

  const own = await price(priceSale(kit, sale(TRADE_MEME_TYPE, atoms, "sui", TRADE_LAUNCH_ID), CHAIN));
  const minOut = minimumOut(preview.quoteOutNet, 100n);
  assert.deepEqual(own.ask, {
    trade: { kind: "sale", coin_type: TRADE_MEME_TYPE, amount: atoms.toString(), min_out: minOut.toString(), launch_id: TRADE_LAUNCH_ID, payout: "sui", slippage_bps: 100 },
    inCoin: TRADE_MEME_TYPE, amountIn: atoms, outCoin: SUI_COIN_TYPE, minOut,
  });
  assert.equal(asked.length, 0);
  // 5,000 SUI over 690M coins: a million of them bring about 5.6 SUI.
  assert.deepEqual(own.landed!(landed(soldEvent(ADDRESS, preview))), { received: "5.61 SUI" });

  // The wallet holds none of the curve's coin yet, so the router's price is no offer.
  const other = await price(priceSale(kit, sale(TRADE_MEME_TYPE, atoms, "usdc", TRADE_LAUNCH_ID), CHAIN));
  assert.equal(asked[0]!.amount_in, preview.quoteOutNet.toString());
  assert.deepEqual([other.ask.outCoin, other.ask.minOut], [USDC_COIN_TYPE, 19_800_000n]);
  assert.deepEqual(other.landed!(landed(soldEvent(ADDRESS, preview))), {}, "what the curve paid is not what arrived");

  // The curve pays nothing for one atom, and 1 MIST for 400,000, which the router calls no USDC: a sale with no least would take any price.
  const tooSmall = { kind: "failed", message: "Amount too small to sell." };
  assert.deepEqual(await refusal(priceSale(kit, sale(TRADE_MEME_TYPE, 1n, "sui", TRADE_LAUNCH_ID), CHAIN)), tooSmall);
  const dust = setup(t, () => ({ amount_out: "0", quote_id: null }));
  assert.deepEqual(await refusal(priceSale(dust.kit, sale(TRADE_MEME_TYPE, 400_000n, "usdc", TRADE_LAUNCH_ID), CHAIN)), tooSmall);
  assert.deepEqual(dust.asked.map(({ amount_in }) => amount_in), ["1"]);
  assert.deepEqual(await refusal(priceBuy(kit, buy(ON_CURVE, TRADE_MEME_TYPE, "0.000000001", "sui"), CHAIN)), { kind: "failed", message: "Amount too small to buy." });
});
