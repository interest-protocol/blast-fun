import { bcs } from "@mysten/sui/bcs";
import { coinWithBalance, Transaction, type TransactionObjectArgument } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { blastTradeFeeAtoms } from "@blast/core/lib/blast-trade-fee.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { grossForNetOut } from "@blast/core/modules/social/trades/cetus-route.ts";
import { appPadRefusal, evaluateAppTrade, type AppPad, type NewerPackage } from "@blast/core/modules/sponsor/app-contracts.ts";
import { dryRunVerdict, simulationBytes } from "@blast/server/modules/social/trades/chain.ts";
import type { BatchDependencies } from "@blast/server/modules/social/trades/trade-batch.ts";

import type { BuildResult, PriceRefusal, TradeAsk, TradePort, TradePrice } from "../../chains.ts";
import { coinTypeOf, type SuiGas } from "../gas.ts";
import { wholeSwaps } from "../whole-swaps.ts";
import { curveImpact, SWAP_SLIPPAGE_BPS, together, type createSuiSwap, type Swap } from "../swap.ts";
import type { PadKind } from "./contracts.ts";
import { readPadCurve, type PadCurve } from "./curve.ts";

export type PadTradeDependencies = Readonly<{
  batch: () => Pick<BatchDependencies, "chain" | "router" | "now">;
  swap: ReturnType<typeof createSuiSwap>;
  /** The curve of a coin that another launchpad made, also after it graduated. */
  launchOf(coinType: string): Promise<string | null>;
  /** The launchpads whose coins may be bought on their curve. Selling there always works, so nobody is stuck with a coin. */
  buying: () => Readonly<Record<AppPad, boolean>>;
  /** Whether a newer version of a launchpad's contract may be called once the listed one refuses. */
  followUpgrades: () => boolean;
  gas: Pick<SuiGas, "reserveTrade">;
}>;

type Failed = Readonly<{ refusal: Extract<BuildResult, { refused: unknown }>; byLaunchpad: boolean }>;
type Assembled = Readonly<{ kind: Uint8Array; newerPackage: NewerPackage | null }>;
type Ask = Parameters<TradePort["build"]>[0];
type NoTrade = Readonly<{ refused: "no_route" | "launchpad_off" | "app_update_needed"; details?: Readonly<Record<string, unknown>> }>;
/** What a trade gives now, with its swap when the curve does not take USDC. `curveOut`: what the curve itself gives. */
type Offer = Readonly<{ receive: bigint; curveOut: bigint; swapped: Swap | null; blastFee: bigint; padFee: bigint; impact: number | null }>;

const share = (amount: bigint, part: bigint, whole: bigint) => (whole === 0n ? 0n : amount * part / whole);

/**
 * Trades against USDC on another launchpad's curve, for a coin that has not graduated there. Null for every other coin.
 * The phone's least amount is held at the end of the transaction, whatever the curve and the swap promise themselves. That
 * amount comes from the curve's stored numbers and our own copy of its arithmetic, never from what the launchpad's code quotes.
 */
export function createPadTrades({ batch, swap, launchOf, buying, followUpgrades, gas }: PadTradeDependencies) {
  async function tradable(ask: TradeAsk, signal: AbortSignal): Promise<PadCurve | NoTrade | null> {
    const coinType = coinTypeOf(ask.assetId);
    const launchId = await launchOf(coinType);
    if (!launchId) return null;
    const curve = await readPadCurve(batch().chain.client, launchId, coinType, { nowMs: batch().now(), followUpgrades: followUpgrades() }, signal);
    if (curve === "graduated" || curve === "not_ours") return null;
    if (curve === "closed") return { refused: "no_route", details: { reason: "graduating" } };
    const { kind, buysStopped } = curve;
    if (ask.side === "buy" && !buying()[kind.pad]) return { refused: "launchpad_off" };
    const unknown = appPadRefusal(`${kind.packageId}::${kind.module}`, ask.contractsVersion);
    if (unknown) return { refused: unknown };
    return ask.side === "buy" && buysStopped ? { refused: "no_route", details: { reason: buysStopped } } : curve;
  }

  async function offerBuy(curve: PadCurve, ask: TradeAsk, signal: AbortSignal): Promise<Offer | NoTrade> {
    const { router } = batch();
    const swapped = curve.quoteType === USDC_COIN_TYPE ? null : await swap(router, ask.contractsVersion, USDC_COIN_TYPE, curve.quoteType, ask.payAtoms, signal);
    if (swapped && "refused" in swapped) return swapped;
    const blastFee = swapped ? share(ask.payAtoms, BigInt(router.fee?.bps ?? 0), 10_000n) : blastTradeFeeAtoms(ask.payAtoms, router.fee);
    const paid = swapped?.route.amountOut ?? ask.payAtoms - blastFee;
    const fill = curve.buy(paid);
    if (!fill) return { refused: "no_route", details: { reason: "nearly_full" } };
    const impact = together(true, curveImpact(paid, fill.out, (amount) => curve.buy(amount)?.out ?? 0n), swapped);
    return { receive: fill.out, curveOut: fill.out, swapped, blastFee, padFee: share(ask.payAtoms - blastFee, fill.fee, paid), impact };
  }

  async function offerSale(curve: PadCurve, ask: TradeAsk, signal: AbortSignal): Promise<Offer | NoTrade> {
    const { router } = batch();
    const fill = curve.sell(ask.payAtoms);
    if (!fill) return { refused: "no_route" };
    const swapped = curve.quoteType === USDC_COIN_TYPE ? null : await swap(router, ask.contractsVersion, curve.quoteType, USDC_COIN_TYPE, fill.out, signal);
    if (swapped && "refused" in swapped) return swapped;
    // Without a swap the fee is of the least the curve gives, which the transaction names: never more than the rate.
    const blastFee = swapped?.route.blastFee ?? blastTradeFeeAtoms(minOut(fill.out, ask.slippageBps), router.fee);
    const receive = swapped?.route.amountOut ?? fill.out - blastFee;
    const impact = together(true, curveImpact(ask.payAtoms, fill.out, (amount) => curve.sell(amount)?.out ?? 0n), swapped);
    return { receive, curveOut: fill.out, swapped, blastFee, padFee: share(receive + blastFee, fill.fee, fill.out), impact };
  }

  const offerOf = (curve: PadCurve, ask: TradeAsk, signal: AbortSignal) => (ask.side === "buy" ? offerBuy(curve, ask, signal) : offerSale(curve, ask, signal));

  /** What the curve must give in a sale. Where it pays USDC, also enough for the phone's least amount after the fee. */
  function curveLeastOf(curve: PadCurve, { curveOut }: Offer, { slippageBps, minReceiveAtoms }: Ask): bigint {
    const least = minOut(curveOut, slippageBps);
    if (curve.quoteType !== USDC_COIN_TYPE) return least;
    const needed = grossForNetOut(minReceiveAtoms, batch().router.fee);
    return needed > least ? needed : least;
  }

  async function compose(curve: PadCurve, packageId: string, offer: Offer, ask: Ask): Promise<Transaction> {
    const { sender, minReceiveAtoms: least, payAtoms } = ask;
    const { swapped } = offer;
    const coinType = coinTypeOf(ask.assetId);
    const router = wholeSwaps(batch().router, ask.side === "buy" ? USDC_COIN_TYPE : coinType);
    const tx = new Transaction();
    tx.setSender(sender);
    const splitFee = (from: TransactionObjectArgument, atoms: bigint) => {
      if (!router.fee || atoms === 0n) return;
      const [fee] = tx.splitCoins(from, [tx.pure.u64(atoms)]);
      tx.transferObjects([fee!], router.fee.receiver);
    };
    let out: TransactionObjectArgument;
    if (ask.side === "buy") {
      let payment: TransactionObjectArgument = tx.add(coinWithBalance({ type: USDC_COIN_TYPE, balance: payAtoms, useGasCoin: false }));
      if (swapped) payment = await router.appendSwap(tx, swapped.route, payment, SWAP_SLIPPAGE_BPS);
      else splitFee(payment, offer.blastFee);
      const bought = appendBuy(tx, { ...curve, packageId }, coinType, payment, swapped ? null : payAtoms - offer.blastFee, least);
      out = bought.coin;
      // Nothing is left in it, unless the curve filled up a moment before. Then USDC goes back, and another coin stops the trade.
      if (swapped) tx.moveCall({ target: `${normalizeSuiAddress("0x2")}::coin::destroy_zero`, typeArguments: [curve.quoteType], arguments: [bought.rest] });
      else tx.moveCall({ target: `${normalizeSuiAddress("0x2")}::coin::send_funds`, typeArguments: [curve.quoteType], arguments: [bought.rest, tx.pure.address(sender)] });
    } else {
      const sold = tx.add(coinWithBalance({ type: coinType, balance: payAtoms, useGasCoin: false }));
      const curveLeast = curveLeastOf(curve, offer, ask);
      out = appendSale(tx, { ...curve, packageId }, coinType, sold, curveLeast);
      if (swapped) out = await router.appendSwap(tx, swapped.route, out, ask.slippageBps);
      else splitFee(out, blastTradeFeeAtoms(curveLeast, router.fee));
    }
    // Whatever the launchpad's code gave: Sui itself names its coin, holds it to the least amount and gives all of it to the wallet.
    tx.moveCall({ target: `${normalizeSuiAddress("0x2")}::coin::value`, typeArguments: [ask.side === "buy" ? coinType : USDC_COIN_TYPE], arguments: [out] });
    const [held] = tx.splitCoins(out, [tx.pure.u64(least)]);
    tx.mergeCoins(out, [held!]);
    tx.transferObjects([out], sender);
    return tx;
  }

  /** Null when it passed. `byLaunchpad`: the launchpad's own call stopped it, not a swap or the wallet. */
  async function dryRun(kind: Uint8Array, curve: PadCurve, offer: Offer, ask: Ask, signal: AbortSignal): Promise<Failed | null> {
    const { chain } = batch();
    const bytes = simulationBytes({ kind, sender: ask.sender, gasOwner: ask.sender, price: await chain.referenceGasPrice(signal) });
    const outCoin = ask.side === "buy" ? coinTypeOf(ask.assetId) : USDC_COIN_TYPE;
    const result = await chain.simulate(bytes, signal);
    const verdict = dryRunVerdict(result, { aggregatorPackage: offer.swapped?.route.aggregatorPackage ?? "0x0", sender: ask.sender, outCoin }, bytes);
    if (verdict.status === "passed") return null;
    observeMetric("social.app_order", { outcome: "pad_dry_run_failed", code: `${curve.kind.pad}_${verdict.failure}` });
    // The curve was read a moment ago, so what it refuses is the price.
    if (verdict.failure === "slippage" || verdict.failure === "abort") {
      const at = result.FailedTransaction?.effects?.status.error?.command;
      const call = at === undefined ? null : bcs.TransactionKind.parse(kind).ProgrammableTransaction?.commands[at]?.MoveCall;
      return { refusal: { refused: "price_changed" }, byLaunchpad: verdict.failure === "abort" && call?.module === curve.kind.module && call.package === curve.kind.packageId };
    }
    return { refusal: { refused: verdict.failure === "insufficient" ? "balance_changed" : "no_route" }, byLaunchpad: false };
  }

  /** The trade through one package, checked against the app's list and tried once without sending it. */
  async function assemble(curve: PadCurve, offer: Offer, ask: Ask, newerPackage: NewerPackage | null, signal: AbortSignal): Promise<Assembled | Failed> {
    const transaction = await compose(curve, newerPackage?.used ?? curve.kind.packageId, offer, ask);
    const kind = await transaction.build({ client: batch().chain.client, onlyTransactionKind: true });
    const checked = evaluateAppTrade({ kind: bcs.TransactionKind.parse(kind), sender: ask.sender, contractsVersion: ask.contractsVersion, newerPackage });
    if (!checked.allowed) {
      observeMetric("social.app_order", { outcome: "contracts_refused", code: checked.code });
      return { refusal: { refused: "no_route" }, byLaunchpad: false };
    }
    signal.throwIfAborted();
    const failed = await dryRun(kind, curve, offer, ask, signal).catch((error: unknown) => {
      // No answer says nothing about the trade: the next look builds again.
      throw signal.aborted ? error : new PresaleRouteError("service_unavailable");
    });
    return failed ?? { kind, newerPackage };
  }

  /** The listed package first: its code was read. The newer one only when the launchpad's own call refuses there. */
  async function assembleWorking(curve: PadCurve, offer: Offer, ask: Ask, signal: AbortSignal): Promise<Assembled | Failed> {
    const checked = await assemble(curve, offer, ask, null, signal);
    if (!("refusal" in checked) || !checked.byLaunchpad || !curve.newerPackage) return checked;
    return assemble(curve, offer, ask, { listed: curve.kind.packageId, used: curve.newerPackage }, signal);
  }

  return Object.freeze({
    async price(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | PriceRefusal | null> {
      const curve = await tradable(ask, signal);
      if (!curve || "refused" in curve) return curve;
      const offer = await offerOf(curve, ask, signal);
      if ("refused" in offer) return offer;
      const { feeBps, creatorFeeBps } = curve;
      const creatorFeeUsd = share(offer.padFee, BigInt(creatorFeeBps), BigInt(feeBps + creatorFeeBps));
      return {
        receiveAtoms: offer.receive, minReceiveAtoms: minOut(offer.receive, ask.slippageBps),
        blastFeeBps: batch().router.fee?.bps ?? 0, blastFeeUsd: offer.blastFee,
        launchpad: { feeBps, feeUsd: offer.padFee - creatorFeeUsd, creatorFeeBps, creatorFeeUsd },
        priceImpactBps: offer.impact, blastCostUsd: 0n,
      };
    },

    async build(ask: Ask, signal: AbortSignal): Promise<BuildResult | null> {
      const curve = await tradable(ask, signal);
      if (!curve) return null;
      if ("refused" in curve) return { refused: curve.refused === "launchpad_off" ? "launchpad_off" : "no_route" };
      // Nobody signs another fee than the one they saw. For a coin that graduated since, the ordinary trade checks it.
      if ((batch().router.fee?.bps ?? 0) !== ask.feeBps) return { refused: "price_changed" };
      const offer = await offerOf(curve, ask, signal);
      if ("refused" in offer) return { refused: "no_route" };
      if (offer.receive < ask.minReceiveAtoms) return { refused: "price_changed" };
      const payCoin = ask.side === "buy" ? USDC_COIN_TYPE : coinTypeOf(ask.assetId);
      if (await batch().chain.balance(ask.sender, payCoin, signal) < ask.payAtoms) return { refused: "balance_changed" };

      const checked = await assembleWorking(curve, offer, ask, signal);
      if ("refusal" in checked) return checked.refusal;
      const { newerPackage } = checked;
      if (newerPackage) observeMetric("social.app_order", { outcome: "pad_newer_package", code: curve.kind.pad });
      const usdc = `sui:${USDC_COIN_TYPE}`;
      const built = await gas.reserveTrade({
        sender: ask.sender, kindBytes: checked.kind, contractsVersion: ask.contractsVersion, signal,
        pay: { assetId: ask.side === "buy" ? usdc : ask.assetId, atoms: ask.payAtoms },
        receive: { assetId: ask.side === "buy" ? ask.assetId : usdc, minAtoms: ask.minReceiveAtoms, to: ask.sender, promised: true },
      });
      // The phone proves on Sui itself that the one is an upgrade of the other.
      return "refused" in built || !newerPackage ? built : { ...built, payload: { ...built.payload, newer_package: newerPackage } };
    },
  });
}

const shared = (tx: Transaction, ref: Readonly<{ objectId: string; initialSharedVersion: string }>, mutable: boolean) => tx.sharedObjectRef({ ...ref, mutable });
const clock = (tx: Transaction) => shared(tx, { objectId: normalizeSuiAddress("0x6"), initialSharedVersion: "1" }, false);
/** Never a referral: Popular would keep the first one of a wallet for good. */
const noReferral = (tx: Transaction) => tx.pure.option("address", null);

const popularObjects = (tx: Transaction, { shared: { config, treasury, referrals } }: Extract<PadKind, { pad: "popular" }>) =>
  [shared(tx, config, false), shared(tx, treasury, true), shared(tx, referrals, true)];
/** The curve with the package that this transaction calls. */
type Called = PadCurve & Readonly<{ packageId: string }>;
const typeArgumentsOf = ({ kind, quoteType }: PadCurve, coinType: string) => (kind.namesQuote ? [coinType, quoteType] : [coinType]);

/** `amount` null: all that is in `payment`, which only the chain knows after a swap. `rest`: what the curve did not take. */
function appendBuy(tx: Transaction, pad: Called, coinType: string, payment: TransactionObjectArgument, amount: bigint | null, least: bigint) {
  const { kind, packageId, curve, quoteType } = pad;
  const target = `${packageId}::${kind.module}::buy`;
  const typeArguments = typeArgumentsOf(pad, coinType);
  if (kind.pad === "suipump") {
    const [coin, rest] = tx.moveCall({
      target, typeArguments, arguments: [shared(tx, curve, true), payment, tx.pure.u64(least), noReferral(tx), shared(tx, kind.prices, false), clock(tx)],
    });
    return { coin: coin!, rest: rest! };
  }
  const gross = amount === null
    ? tx.moveCall({ target: `${normalizeSuiAddress("0x2")}::coin::value`, typeArguments: [quoteType], arguments: [payment] })
    : tx.pure.u64(amount);
  const [coin] = tx.moveCall({
    target, typeArguments, arguments: [shared(tx, curve, true), ...popularObjects(tx, kind), payment, gross, tx.pure.u64(least), noReferral(tx), clock(tx)],
  });
  return { coin: coin!, rest: payment };
}

function appendSale(tx: Transaction, pad: Called, coinType: string, sold: TransactionObjectArgument, least: bigint): TransactionObjectArgument {
  const { kind, packageId, curve } = pad;
  const [out] = tx.moveCall({
    target: `${packageId}::${kind.module}::sell`,
    typeArguments: typeArgumentsOf(pad, coinType),
    arguments: kind.pad === "suipump"
      ? [shared(tx, curve, true), sold, tx.pure.u64(least), noReferral(tx)]
      : [shared(tx, curve, true), ...popularObjects(tx, kind), sold, tx.pure.u64(least), noReferral(tx), clock(tx)],
  });
  return out!;
}
