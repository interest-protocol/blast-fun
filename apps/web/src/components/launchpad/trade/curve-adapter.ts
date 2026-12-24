// Spot Buy and Sell on a Live bonding curve, as adapters of the shared
// transaction boundary (`docs/launchpad/transactions.md`). Each review reads
// the launch and balances fresh, previews with the SDK (`previewBuy`,
// `previewSell`), and builds with the SDK (`LaunchpadTransactions.buy`,
// `sell`); success needs the completed `Bought` or `Sold` event.

import { ownAmount } from "#web/components/blast-ui/use-shell-prefs.ts";
import { shortAddress as shortId } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions, previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";
import { Transaction } from "@mysten/sui/transactions";
import type { CurvePaymentBuild, CurvePayoutBuild, CurvePayoutRequest } from "@blast/core/modules/launchpad-coin/curve-payment.ts";
import { CurveSponsorshipUnavailable, requestCurveSponsorship, requestCurvePayment, requestCurvePayout } from "./curve-payment-client.ts";
import { readSponsoredBytes } from "#web/lib/sponsored-bytes.ts";
import { normalizeStructTag, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { MaterialFact } from "../transaction/action-machine.ts";
import type { ActionContext, Eligibility, LaunchpadActionAdapter } from "../transaction/preflight.ts";
import { blastPaysGas } from "../transaction/signer.ts";
import { AMOUNT_REFUSALS, parseTradeAmount } from "./amount.ts";
import { curveFeeValue, quoteAmount } from "./quote-asset.ts";
import { readCurve, type Curve } from "./curve-read.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { bpsPercent, isSlippageBps, minimumOut, slippageAbove } from "@blast/core/lib/bps.ts";
import { NotSent, PRICE_MOVED } from "#web/components/social/trade/trade-turns.ts";
import { REQUOTE_MARGIN_MS } from "#web/components/social/trades/trade-quote-view.ts";

export type TradeDirection = "buy" | "sell";

export type CurveTradeInput = Readonly<{
  launchId: string;
  direction: TradeDirection;
  /** Quick trades can start balances with the launch read. Verify both types against the fresh launch. */
  /** A Home Quick Buy never displays the existing balance of its output coin. */
  quickBuy?: true;
  balanceTypes?: Pick<Curve["launch"], "quoteType" | "memeType">;
  /** The amount as typed: Quote to spend for a buy, the coin to sell for a sell. */
  amount: string;
  /** How far below the previewed amount the creator still accepts, in basis points. */
  slippageBps: bigint;
  /** Minimum shown when Buy/Sell was clicked; fresh reads must never lower it. */
  minimumOut?: bigint;
  /** Home pays out in this currency even when the curve quotes in another. */
  payout?: CurvePayoutRequest["payout"];
  /** The least such a sale may pay out, once it is held to the price of its press. */
  minimumPayout?: bigint;
  /** A sealed, wallet-bound swap funds this buy in the same transaction. */
  payment?: Readonly<{ coinType: string; symbol: string; decimals: number; quoteId: string; quoteAmount: string; expiresAtMs: number }>;
  /** Asks for `payment` again, for a buy whose quote ran out while it waited. `minimumOut` stays the press's. */
  requote?: () => Promise<NonNullable<CurveTradeInput["payment"]>>;
}>;

const NO_PRICE = "Could not read the price of your press. Nothing was sent. Try again.";

type CurveFresh = Readonly<{ curve: Curve; quote: bigint; meme: bigint | null; paymentBalance: bigint | null; routed: CurvePaymentBuild | null; payout: CurvePayoutBuild | null }>;

/** The atomic decimals of the amount each direction takes. */
export function inputDecimals(direction: TradeDirection, curve: Pick<Curve, "decimals" | "quote">): number {
  return direction === "buy" ? curve.quote.decimals : curve.decimals;
}

function blocked(code: Extract<Eligibility, { eligible: false }>["code"], message: string): Eligibility {
  return { eligible: false, code, message };
}

/** Why the curve cannot take this trade now, by lifecycle; null while it is Live. */
function lifecycleProblem(curve: Curve): Eligibility | null {
  switch (curve.launch.lifecycle) {
    case "Live":
      return null;
    case "OpeningRound":
      return blocked("stale-lifecycle", "The opening round is still running, so the curve does not trade yet. Bid in the round, or wait until it settles.");
    case "MigrationReady":
      return blocked("stale-lifecycle", "The curve reached its graduation target and is closed. The coin moves to its venue pool next; trade it there.");
    case "Migrated":
      return blocked("stale-route", "This coin has graduated from its curve. Trade it on its venue pool instead.");
  }
}

function routedPaymentProblem(input: CurveTradeInput, fresh: CurveFresh): Eligibility | null {
  if (!input.payment) return null;
  const pay = parseTradeAmount(input.amount, input.payment.decimals);
  if (!pay.ok || fresh.paymentBalance === null || pay.atomic > fresh.paymentBalance)
    return blocked("insufficient-balance", "Your wallet does not hold enough of the selected payment coin.");
  if (!fresh.routed || fresh.routed.expires_at_ms <= Date.now())
    return blocked("ineligible", "The payment quote expired. Refresh it and try again.");
  return null;
}

function lifecycleFact(curve: Curve): string {
  return curve.launch.lifecycle === "Live" ? "Live: the bonding curve is open" : curve.launch.lifecycle;
}

/** What a trade of `amount` brings at the curve's price as it was read. */
function expectedOut({ launch }: Curve, amount: bigint, direction: TradeDirection): bigint {
  return direction === "buy" ? previewBuy(launch, amount).memeOutNet : previewSell(launch, amount, launch.sellBurnBps).quoteOutNet;
}

/** False once the price is worse than the one the trade is held to. */
function acceptsOutput({ minimumOut: least, minimumPayout }: CurveTradeInput, { curve, payout }: CurveFresh, amount: bigint, direction: TradeDirection): boolean {
  if (payout && minimumPayout !== undefined && BigInt(payout.minimum_payout) < minimumPayout) return false;
  return least === undefined || (least > 0n && expectedOut(curve, amount, direction) >= least);
}

/** The least a trade of `amount` accepts: what the trader was shown, or the curve's price as it was read less the slippage. */
function leastOut(input: CurveTradeInput, curve: Curve, amount: bigint, direction: TradeDirection): bigint {
  return input.minimumOut ?? minimumOut(expectedOut(curve, amount, direction), input.slippageBps);
}

function routedPayoutType(input: CurveTradeInput, curve: Curve) {
  if (input.direction !== "sell" || !input.payout) return null;
  const type = SOCIAL_TRADE_BASE_COINS[input.payout];
  return normalizeStructTag(type) === normalizeStructTag(curve.launch.quoteType) ? null : type;
}

function sellFacts(fresh: CurveFresh, input: CurveTradeInput, amount: bigint): MaterialFact[] {
  const { curve } = fresh;
  const formatQuote = (atoms: bigint) => quoteAmount(atoms, curve.quote);
  const coin = (atoms: bigint) => `${atomsGrouped(atoms, curve.decimals)} ${curve.symbol}`;
  const preview = previewSell(curve.launch, amount, curve.launch.sellBurnBps);
  const fees = curveFeeValue(preview.quoteFee, preview.memeFee, formatQuote, coin);
  const payoutSymbol = input.payout?.toUpperCase() ?? curve.quote.symbol;
  const minimumPayout = fresh.payout
    ? `${atomsGrouped(BigInt(fresh.payout.minimum_payout), input.payout === "sui" ? 9 : 6)} ${payoutSymbol}`
    : formatQuote(input.minimumOut ?? minimumOut(preview.quoteOutNet, input.slippageBps));
  return [
    { key: "trade", label: "Trade", value: `Sell ${curve.symbol} for ${payoutSymbol}` },
    { key: "meme-in", label: "You sell", value: coin(preview.memeInGross) },
    { key: "quote-out", label: fresh.payout ? "Curve proceeds before conversion" : "You receive about", value: formatQuote(preview.quoteOutNet) },
    { key: "minimum-out", label: "Fewest you accept", value: minimumPayout },
    ...(preview.pendingBurnDelta > 0n ? [{ key: "burn", label: "Burned", value: coin(preview.pendingBurnDelta) }, { key: "burn-rate", label: "Burn rate", value: `${bpsPercent(preview.burnBps)} of the sale, after fee` }] : []),
    ...(fees ? [{ key: "fees", label: "Fee", value: fees }] : []),
  ];
}

/** The slippage a sale that waited still has over the payout of its press, now that the price is `now`; null when it has too little to go. */
function slippageLeft(now: CurvePayoutBuild, least: bigint, slippageBps: number): number | null {
  if (BigInt(now.minimum_payout) >= least) return slippageBps;
  // One atom low, so the rounding of the server's minimum never makes this too high.
  const expected = (BigInt(now.minimum_payout) - 1n) * 10_000n / BigInt(10_000 - slippageBps);
  const left = slippageAbove(expected, least, slippageBps);
  // 0.01% fails on Sui at the first move, and costs an outside wallet its network fee.
  return left > 1 ? left : null;
}

function checkedSponsorship(response: Awaited<ReturnType<typeof requestCurveSponsorship>>, kind: Uint8Array, sender: string) {
  const bytes = readSponsoredBytes(response.transaction_bytes, kind, sender);
  if (!bytes || response.transaction_kind_bytes !== toBase64(kind) || response.expires_at_ms <= Date.now() + 5_000) {
    throw new Error("The sponsored transaction does not match this trade. Nothing was signed.");
  }
  return { transaction: Transaction.from(bytes), reservationId: response.reservation_id, expiresAtMs: response.expires_at_ms };
}

async function preparePayout(transaction: Transaction, payout: CurvePayoutBuild, { client, signer }: ActionContext<CurveTradeInput>) {
  if (!payout.sponsored) return { transaction };
  transaction.setSender(signer.address);
  const kind = await transaction.build({ client, onlyTransactionKind: true });
  return checkedSponsorship(payout.sponsored, kind, signer.address);
}

/** One adapter per direction: each completes only on its own event. */
export function curveTradeAdapter(direction: TradeDirection, routePayment = requestCurvePayment, sponsorTrade = requestCurveSponsorship, routePayout = requestCurvePayout): LaunchpadActionAdapter<CurveTradeInput, CurveFresh> {
  let sponsored: Readonly<{ key: string; transaction: Transaction; reservationId: string; expiresAtMs: number }> | null = null;
  const amountOf = (input: CurveTradeInput, curve: Curve) => parseTradeAmount(direction === "buy" && input.payment ? atomsGrouped(BigInt(input.payment.quoteAmount), curve.quote.decimals) : input.amount, inputDecimals(direction, curve));

  async function readRoutedPayment({ input, signer }: ActionContext<CurveTradeInput>, curve: Curve, payment: NonNullable<CurveTradeInput["payment"]>, walletPaysGas: boolean) {
    const amount = parseTradeAmount(input.amount, payment.decimals);
    const funding = BigInt(payment.quoteAmount);
    if (!amount.ok || funding <= 0n || payment.coinType === curve.launch.quoteType || payment.expiresAtMs <= Date.now()) throw new Error("The payment quote expired or changed. Refresh it and try again.");
    const minimum = input.minimumOut ?? minimumOut(previewBuy(curve.launch, funding).memeOutNet, input.slippageBps);
    const routed = await routePayment(signer, input.launchId, payment.quoteId, minimum, walletPaysGas);
    if (routed.sender !== normalizeSuiAddress(signer.address) || routed.launch_id !== input.launchId || routed.quote_type !== curve.launch.quoteType || routed.payment_type !== payment.coinType || routed.payment_amount !== amount.atomic.toString() || routed.quote_amount !== payment.quoteAmount || routed.min_meme_out !== minimum.toString() || routed.expires_at_ms !== payment.expiresAtMs) throw new Error("The payment route does not match this trade. Nothing was signed.");
    return routed;
  }

  /** What a sale paid out in another currency asks the server for; null for every other trade. */
  function payoutBody(input: CurveTradeInput, curve: Curve): CurvePayoutRequest | null {
    const amount = amountOf(input, curve);
    if (!routedPayoutType(input, curve) || !input.payout || !amount.ok || !isSlippageBps(input.slippageBps) || lifecycleProblem(curve)) return null;
    return {
      launch_id: input.launchId, direction: "sell", meme_type: curve.launch.memeType,
      payout: input.payout, amount: amount.atomic.toString(), slippage_bps: Number(input.slippageBps),
    };
  }

  async function askPayout(signer: ActionContext<CurveTradeInput>["signer"], body: CurvePayoutRequest): Promise<CurvePayoutBuild> {
    const sponsored = blastPaysGas(signer);
    try {
      const payout = await routePayout(signer, sponsored ? { ...body, sponsor: true } : body);
      if (sponsored && !payout.sponsored) throw new Error("The sponsored payout could not be verified.");
      return payout;
    } catch (error) {
      if (signer.kind !== "wallet" || !(error instanceof CurveSponsorshipUnavailable)) throw error;
      return routePayout(signer, body);
    }
  }

  async function readRoutedPayout({ input, signer }: ActionContext<CurveTradeInput>, curve: Curve, held: bigint) {
    const type = routedPayoutType(input, curve);
    let body = payoutBody(input, curve);
    if (!type || !body || BigInt(body.amount) > held) return null;
    let payout: CurvePayoutBuild | null = null;
    if (input.minimumPayout !== undefined) {
      const now = await routePayout(signer, body);
      const left = slippageLeft(now, input.minimumPayout, body.slippage_bps);
      // With nothing left this price is the answer: `eligibility` refuses it, and it takes no place at the sponsor.
      if (left === null) payout = now;
      else body = { ...body, slippage_bps: left };
    }
    payout ??= await askPayout(signer, body);
    if (payout.sender !== normalizeSuiAddress(signer.address) || payout.launch_id !== input.launchId
      || normalizeStructTag(payout.meme_type) !== normalizeStructTag(body.meme_type)
      || normalizeStructTag(payout.payout_type) !== normalizeStructTag(type)
      || payout.amount !== body.amount || payout.slippage_bps !== body.slippage_bps || payout.expires_at_ms <= Date.now()) {
      throw new Error("The payout route does not match this sale. Nothing was signed.");
    }
    return payout;
  }

  /** The trade; `payGas` lets a buy's SUI come from the wallet's gas coin when the wallet pays its own gas. */
  function buildTrade(fresh: CurveFresh, { deployment, input, signer }: ActionContext<CurveTradeInput>, payGas: boolean): Transaction {
    const { curve } = fresh;
    if (fresh.payout) return Transaction.fromKind(fresh.payout.transaction_kind_bytes);
    if (direction === "buy" && fresh.routed) return Transaction.fromKind(fresh.routed.transaction_kind_bytes);
    const amount = amountOf(input, curve);
    if (!amount.ok) throw new RangeError(AMOUNT_REFUSALS[amount.reason]);
    const launch = { objectId: curve.launch.objectId, initialSharedVersion: curve.launch.initialSharedVersion, mutable: true as const };
    const transactions = new LaunchpadTransactions(launchpadDeployment(deployment));
    const types = { memeType: curve.launch.memeType, quoteType: curve.launch.quoteType };
    const recipient = normalizeSuiAddress(signer.address);
    const least = leastOut(input, curve, amount.atomic, direction);
    if (direction === "buy") return transactions.buy({ ...types, launch, quoteAmount: amount.atomic, minMemeOut: least, recipient, useGasCoin: payGas });
    return transactions.sell({ ...types, launch, memeAmount: amount.atomic, minQuoteOut: least, recipient });
  }

  return {
    action: direction === "buy" ? "curve-buy" : "curve-sell",
    spends({ payment, balanceTypes }, signer) {
      const coin = direction === "buy" ? payment?.coinType ?? balanceTypes?.quoteType : balanceTypes?.memeType;
      if (!coin) return null;
      // An outside wallet pays the network fee itself when Blast cannot.
      return signer.kind === "wallet" ? [coin, SUI_COIN_TYPE] : [coin];
    },
    async hold({ client, deployment, signer, input }) {
      if (input.minimumOut !== undefined) return input;
      const read = await readCurve(client, deployment, input.launchId, Date.now());
      const amount = read.status === "ok" ? amountOf(input, read.curve) : null;
      if (read.status !== "ok" || !amount?.ok || !isSlippageBps(input.slippageBps)) throw new NotSent(NO_PRICE);
      const problem = lifecycleProblem(read.curve);
      if (problem && !problem.eligible) throw new NotSent(problem.message);
      const payout = direction === "sell" ? payoutBody(input, read.curve) : null;
      if (payout) return { ...input, minimumPayout: BigInt((await routePayout(signer, payout)).minimum_payout) };
      return { ...input, minimumOut: leastOut(input, read.curve, amount.atomic, direction) };
    },
    async renew(input) {
      const { payment, requote } = input;
      return payment && requote && payment.expiresAtMs <= Date.now() + REQUOTE_MARGIN_MS ? { ...input, payment: await requote() } : input;
    },
    async readFresh(context: ActionContext<CurveTradeInput>) {
      const { client, deployment, signer, input } = context;
      const payment = direction === "buy" ? input.payment : undefined;
      const balances = ({ quoteType, memeType }: NonNullable<CurveTradeInput["balanceTypes"]>) => Promise.all([
        client.core.getBalance({ owner: signer.address, coinType: quoteType }),
        direction === "buy" && input.quickBuy ? null : client.core.getBalance({ owner: signer.address, coinType: memeType }),
        payment ? client.core.getBalance({ owner: signer.address, coinType: payment.coinType }) : null,
      ]);
      const types = input.balanceTypes;
      const [read, early] = await Promise.all([
        readCurve(client, deployment, input.launchId, Date.now()),
        types ? balances(types) : null,
      ]);
      if (read.status !== "ok") {
        return { objects: [{ role: "The launch", objectId: input.launchId, type: null, lineage: "launchpad" }], value: null };
      }
      const { curve } = read;
      if (types && (normalizeStructTag(types.quoteType) !== normalizeStructTag(curve.launch.quoteType) || normalizeStructTag(types.memeType) !== normalizeStructTag(curve.launch.memeType))) {
        throw new Error("The launch’s coins changed. Nothing was signed.");
      }
      const [quote, coin, paid] = early ?? await balances(curve.launch);
      const routed = payment ? await readRoutedPayment(context, curve, payment, !blastPaysGas(signer)) : null;
      const paymentBalance = paid ? BigInt(paid.balance.balance) : null;
      const meme = coin ? BigInt(coin.balance.balance) : null;
      const payout = meme === null ? null : await readRoutedPayout(context, curve, meme);
      return {
        objects: [{ role: "The launch", objectId: curve.launch.objectId, type: curve.objectType, lineage: "launchpad" }],
        value: { curve, quote: BigInt(quote.balance.balance), meme, paymentBalance, routed, payout },
      };
    },
    eligibility(fresh, { input }) {
      const lifecycle = lifecycleProblem(fresh.curve);
      if (lifecycle) return lifecycle;
      const amount = amountOf(input, fresh.curve);
      if (!amount.ok) return blocked("ineligible", AMOUNT_REFUSALS[amount.reason]);
      if (!isSlippageBps(input.slippageBps)) return blocked("ineligible", "Choose a slippage tolerance below 100%.");
      const paymentProblem = direction === "buy" ? routedPaymentProblem(input, fresh) : null;
      if (paymentProblem) return paymentProblem;
      if (direction === "buy" && !input.payment && amount.atomic > fresh.quote) {
        return blocked("insufficient-balance", `Your wallet holds ${ownAmount(quoteAmount(fresh.quote, fresh.curve.quote))}, less than this buy.`);
      }
      if (direction === "sell" && fresh.meme === null) return blocked("ineligible", "Refresh your balance before selling.");
      if (direction === "sell" && fresh.meme !== null && amount.atomic > fresh.meme) {
        return blocked(
          "insufficient-balance",
          `Your wallet holds ${ownAmount(atomsGrouped(fresh.meme, fresh.curve.decimals))} ${fresh.curve.symbol}, less than this sale.`,
        );
      }
      if (routedPayoutType(input, fresh.curve) && !fresh.payout) {
        return blocked("ineligible", "The selected payout is unavailable. Nothing was signed.");
      }
      if (!acceptsOutput(input, fresh, amount.atomic, direction)) return blocked("ineligible", PRICE_MOVED);
      return { eligible: true };
    },
    preview(fresh, { input }) {
      const { curve } = fresh;
      const formatQuote = (atoms: bigint) => quoteAmount(atoms, curve.quote);
      const coin = (atoms: bigint) => `${atomsGrouped(atoms, curve.decimals)} ${curve.symbol}`;
      const amount = amountOf(input, curve);
      if (!amount.ok) throw new RangeError(AMOUNT_REFUSALS[amount.reason]);
      const common: MaterialFact[] = [
        { key: "slippage", label: "Slippage tolerance", value: bpsPercent(input.slippageBps) },
        { key: "lifecycle", label: "Launch state", value: lifecycleFact(curve) },
        {
          key: "route",
          label: "Route",
          value: `Blast bonding curve, launch ${shortId(curve.launch.objectId)} at version ${curve.observation.version}`,
        },
        { key: "balance-quote", label: `Your ${curve.quote.symbol} balance`, value: quoteAmount(fresh.quote, fresh.curve.quote) },
        ...(fresh.meme === null ? [] : [{ key: "balance-meme", label: `Your ${curve.symbol} balance`, value: coin(fresh.meme) }]),
      ];
      if (direction === "buy") {
        const preview = previewBuy(curve.launch, amount.atomic);
        const fees = curveFeeValue(preview.quoteFee, preview.memeFee, formatQuote, coin);
        return [
          { key: "trade", label: "Trade", value: `Buy ${curve.symbol} with ${curve.quote.symbol}` },
          ...(input.payment ? [
            { key: "payment-in", label: "You pay", value: `${input.amount} ${input.payment.symbol}` },
            { key: "payment-route", label: "Payment route", value: `${input.payment.symbol} → ${curve.quote.symbol} → ${curve.symbol}` },
            { key: "quote-in", label: "Curve payment", value: formatQuote(preview.quoteInGross) },
          ] : [{ key: "quote-in", label: "You pay", value: formatQuote(preview.quoteInGross) }]),
          ...(preview.quoteRefund > 0n ? [{ key: "refund", label: "Refund", value: formatQuote(preview.quoteRefund) }] : []),
          { key: "meme-out", label: "You receive about", value: coin(preview.memeOutNet) },
          { key: "minimum-out", label: "Fewest you accept", value: coin(input.minimumOut ?? minimumOut(preview.memeOutNet, input.slippageBps)) },
          ...(fees ? [{ key: "fees", label: "Fee", value: fees }] : []),
          ...(preview.crossedThreshold
            ? [{ key: "graduation", label: "Graduation", value: "This buy reaches the graduation target; the curve closes after it." }]
            : []),
          ...common,
        ];
      }
      return [...sellFacts(fresh, input, amount.atomic), ...common];
    },
    build: (fresh, context) => buildTrade(fresh, context, !blastPaysGas(context.signer)),
    async prepare(transaction, fresh, context) {
      const { signer, client, input } = context;
      if (fresh.payout) return preparePayout(transaction, fresh.payout, context);
      if (!blastPaysGas(signer)) return { transaction };
      transaction.setSender(signer.address);
      const kind = await transaction.build({ client, onlyTransactionKind: true });
      const key = `${normalizeSuiAddress(signer.address)}:${toBase64(kind)}`;
      if (sponsored?.key === key && sponsored.expiresAtMs > Date.now() + 5_000) return sponsored;
      const amount = amountOf(input, fresh.curve);
      if (!amount.ok) throw new RangeError(AMOUNT_REFUSALS[amount.reason]);
      const minimum = leastOut(input, fresh.curve, amount.atomic, direction);
      let response: Awaited<ReturnType<typeof sponsorTrade>>;
      try {
        response = await sponsorTrade(signer, {
          launch_id: input.launchId, sponsor: true, direction,
          amount: fresh.routed?.payment_amount ?? amount.atomic.toString(), min_out: minimum.toString(),
          ...(input.payment ? { quote_id: input.payment.quoteId } : {}),
        });
      } catch (error) {
        // Only an outside wallet can cover an unavailable sponsor with its own gas.
        if (signer.kind !== "wallet" || !(error instanceof CurveSponsorshipUnavailable)) throw error;
        if (input.payment && fresh.routed?.payment_type === SUI_COIN_TYPE) {
          const walletPaid = await readRoutedPayment(context, fresh.curve, input.payment, true);
          return { transaction: Transaction.fromKind(walletPaid.transaction_kind_bytes) };
        }
        return { transaction: buildTrade(fresh, context, true) };
      }
      sponsored = { key, ...checkedSponsorship(response, kind, signer.address) };
      return sponsored;
    },
    expiresAtMs: (fresh) => fresh.payout?.expires_at_ms ?? fresh.routed?.expires_at_ms,
    completion: { kind: "event", source: "launchpad", event: direction === "buy" ? "Bought" : "Sold" },
    affectedReads: (input) => [
      `launch:${input.launchId}`,
      `curve:${input.launchId}`,
      `chart:${input.launchId}`,
      `activity:${input.launchId}`,
      "wallet:balances",
    ],
  };
}
