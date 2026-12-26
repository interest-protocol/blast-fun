import { launchpadDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { venueWitnessType } from "@interest-protocol/blast-sdk/migrators";
import { Inputs, Transaction, type TransactionObjectArgument } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import type { LaunchPostQuantumTerms, LaunchPublishCoin, LaunchPublishStepKind } from "@blast/core/modules/social/contracts/launch.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { firstBuyMemeOut, launchArguments, type LaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { registerCurrencyTransaction } from "@blast/server/modules/social/create/chain.ts";
import { LaunchStepError } from "@blast/server/modules/social/launch/errors.ts";
import type { MemeBytecodeInput, MemeTemplate } from "@blast/server/modules/social/launch/meme-template.ts";
import type { LaunchRouting } from "@blast/server/modules/social/launch/routed-payment.ts";
import type { SealedTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";

/**
 * The launch's three transactions, built from the stored draft on the
 * server. Nothing here signs or sends.
 *
 * 1. `publish_coin`: the coin's own package from the launchpad's template,
 *    its `UpgradeCap` made immutable. Its initializer mints the 1B supply
 *    into a `LaunchTicket` for the creator and sends the `Currency` to the
 *    Coin Registry.
 * 2. `register_currency`: `coin_registry::finalize_registration`, sharing
 *    the `Currency` (the publish's effects name its `Receiving` reference).
 * 3. `create_launch`: the venue adapter's `new`, every setter, `finalize`,
 *    the creator's first buy on the still-owned launch, and `share`, in one
 *    PTB through the SDK. Before `share` no one else can trade, so the first
 *    buy's output is exact and its minimum is that output. With sealed trade
 *    quotes (`routed-payment.ts`) the same sequence is built by hand from the
 *    SDK's public calls, after the swaps that fund it (`routedCreateLaunch`).
 */

/** The coin package's dependencies, in the order `LaunchpadTransactions.publishMeme` lists them. */
export function memeDependencies(deployment: BlastDeployment): string[] {
  const launchpad = launchpadDeployment(deployment);
  return [
    "0x0000000000000000000000000000000000000000000000000000000000000001",
    "0x0000000000000000000000000000000000000000000000000000000000000002",
    launchpad.admin.packageId,
    launchpad.partners.packageId,
    launchpad.vestingPackageId,
    launchpad.core.packageId,
    launchpad.packageId,
  ];
}

export type LaunchFee = Readonly<{ treasury: string; amountMist: bigint }>;

export type LaunchStepInput = Readonly<{
  step: LaunchPublishStepKind;
  deployment: BlastDeployment;
  draft: LaunchDraft;
  rules: LaunchRules;
  logoUrl: string;
  creator: string;
  creatorRecipient: MemeBytecodeInput["creatorRecipient"] | null;
  template: MemeTemplate;
  coin: LaunchPublishCoin | null;
  /** A Blast wallet's step is sponsored: its SUI comes from the account's own coins, never the gas coin. */
  sponsored: boolean;
  postQuantum?: LaunchPostQuantumTerms;
  /** `create_launch` only: Blast's own price for the launch, beside the contract's creation fee. */
  launchFee?: LaunchFee | null;
  /** `create_launch` only: the quotes whose swaps fund the creation fee and/or the first buy. */
  routing?: LaunchRouting | null;
}>;

/** The SDK's own `createLaunch` options, so the hand-built sequence takes exactly what it takes. */
export type CreateLaunchOptions = Parameters<LaunchpadTransactions["createLaunch"]>[0];
/** Supplies a coin at the point in the sequence where the SDK would split it, so commands keep the SDK's order. */
export type LaunchCoinSource = (tx: Transaction) => TransactionObjectArgument;

/**
 * `LaunchpadTransactions.createLaunch` (blast-launchpad-sdk 0.3.0,
 * `src/transactions.ts:1357-1440`) rebuilt from the SDK's public `call` and
 * `migrators` builders, with the creation fee and the first buy's coin taken
 * from `coins` instead of the wallet. The SDK offers no coin arguments on
 * `createLaunch`; until it does, the parity test (`chain.test.ts`) holds this
 * to the SDK's Move calls for both venues, with and without a first buy.
 *
 * Only the server's own options are supported: an opening round or a partner
 * (neither of which the server sets) is refused rather than half-copied.
 */
export function createLaunchWithCoins(builder: LaunchpadTransactions, options: CreateLaunchOptions, coins: Readonly<{ creationFee: LaunchCoinSource; quoteCoin: LaunchCoinSource | null }>, tx: Transaction = new Transaction()): Transaction {
  if ((options.openingRoundMs ?? 0n) !== 0n || options.partner) throw new LaunchStepError("launch_step_routing_unsupported");
  const { call, migrators } = builder;
  const sealedTreasuryCap = tx.object(options.sealedTreasuryCap);
  const venueTicket = tx.add(options.venue === "cetus"
    ? migrators.prepareCetus({
      ...options,
      cetus: options.cetus,
      sealedTreasuryCap,
      admission: tx.add(call.venueAdmission({ venueType: venueWitnessType(migrators.deployment, "cetus") })),
      tickSpacing: options.tier.tickSpacing,
    })
    : migrators.prepareBluefin({
      ...options,
      sealedTreasuryCap,
      currency: options.currency,
      tickSpacing: options.tier.tickSpacing,
      feeRate: options.tier.feeRate,
    }));
  const initializer = tx.add(call.newLaunch({ ...options, sealedTreasuryCap, venueTicket }));
  const settings = { ...options, initializer };
  tx.add(call.setVirtualQuote(settings));
  tx.add(call.setGraduationTarget(settings));
  tx.add(call.setAllocationPlan(settings));
  tx.add(call.setLpFeeSplit(settings));
  const launch = tx.add(call.finalize({ ...settings, creationFee: coins.creationFee(tx) }));
  const { preShareBuy } = options;
  if (preShareBuy) {
    if (!coins.quoteCoin) throw new LaunchStepError("launch_step_routing_unsupported");
    const bought = tx.add(call.buy({ ...options, launch, quoteCoin: coins.quoteCoin(tx), minMemeOut: preShareBuy.minMemeOut }));
    tx.transferObjects([bought[0]!, bought[1]!], normalizeSuiAddress(preShareBuy.recipient));
  }
  tx.add(call.share({ ...options, launch }));
  return tx;
}

/**
 * A `create_launch` funded by sealed trade quotes: each quote's exact input
 * from the wallet (never the gas coin when Blast sponsors the step) swapped
 * first, the exact creation fee and first buy split from the outputs where
 * the SDK would split them from the wallet, the SDK's sequence, and whatever
 * the swaps returned above those amounts sent back to the creator. A leg
 * without a quote is paid from the wallet exactly as the SDK pays it. With a
 * SUI quote coin, the first buy's one quote pays the fee too. What pays the
 * creation fee also pays Blast's launch fee.
 */
async function routedCreateLaunch(builder: LaunchpadTransactions, options: CreateLaunchOptions, routing: LaunchRouting, input: Pick<LaunchStepInput, "creator" | "sponsored" | "launchFee">): Promise<Transaction> {
  const { creator, sponsored, launchFee } = input;
  const tx = new Transaction();
  tx.setSenderIfNotSet(creator);
  const useGasCoin = !sponsored;
  const swap = (quote: SealedTradeQuote) =>
    routing.router.appendSwap(tx, quote.route, tx.coin({ type: quote.inCoin, balance: quote.amountIn, useGasCoin }), quote.slippageBps);
  const feeOutput = routing.fee ? await swap(routing.fee) : null;
  const buyOutput = routing.firstBuy ? await swap(routing.firstBuy) : null;
  const split = (output: TransactionObjectArgument, amount: bigint): LaunchCoinSource => (inner) => inner.splitCoins(output, [inner.pure.u64(amount)])[0]!;
  const direct = (type: string, amount: bigint): LaunchCoinSource => (inner) => inner.coin({ type, balance: amount, useGasCoin });
  const quoteType = normalizeStructTag(options.quoteType);
  const sui = normalizeStructTag(SUI_COIN_TYPE);
  const feePaidBy = feeOutput ?? (quoteType === sui && options.creationFee + (launchFee?.amountMist ?? 0n) > 0n ? buyOutput : null);
  const paySui = (amount: bigint): LaunchCoinSource => feePaidBy ? split(feePaidBy, amount) : direct(sui, amount);
  const firstBuy = options.preShareBuy?.quoteAmount ?? 0n;
  createLaunchWithCoins(builder, options, {
    creationFee: paySui(options.creationFee),
    quoteCoin: firstBuy > 0n ? (buyOutput ? split(buyOutput, firstBuy) : direct(quoteType, firstBuy)) : null,
  }, tx);
  if (launchFee) tx.transferObjects([paySui(launchFee.amountMist)(tx)], launchFee.treasury);
  const change = [feeOutput, buyOutput].filter((output): output is TransactionObjectArgument => output !== null);
  tx.transferObjects(change, creator);
  return tx;
}

/** The SDK `createLaunch` options of a finished draft and its published coin: what both the SDK path and the routed one build. */
export function createLaunchOptions(input: Pick<LaunchStepInput, "deployment" | "draft" | "rules" | "creator"> & Readonly<{ coin: LaunchPublishCoin }>): CreateLaunchOptions {
  const { deployment, draft, rules, coin } = input;
  const currency = coin.currency;
  if (!coin.ticket || !coin.sealed_treasury_cap || !("initial_shared_version" in currency)) throw new LaunchStepError("launch_step_creation_refs_missing");
  const args = launchArguments(draft, rules);
  const memeOut = firstBuyMemeOut(draft, rules);
  const common = {
    memeType: normalizeStructTag(coin.coin_type),
    quoteType: normalizeStructTag(draft.quote_type),
    virtualQuote: args.virtualQuote,
    graduationTarget: args.graduationTarget,
    allocationPlan: { ...args.allocationPlan, recipients: [...args.allocationPlan.recipients] },
    lpFeeSplit: args.lpFeeSplit,
    ticket: Inputs.ObjectRef({ objectId: coin.ticket.object_id, version: coin.ticket.version, digest: coin.ticket.digest }),
    sealedTreasuryCap: Inputs.ObjectRef({
      objectId: coin.sealed_treasury_cap.object_id,
      version: coin.sealed_treasury_cap.version,
      digest: coin.sealed_treasury_cap.digest,
    }),
    currency: { objectId: currency.object_id, initialSharedVersion: currency.initial_shared_version },
    creationFee: BigInt(rules.creation_fee),
    ...(args.firstBuy > 0n ? { preShareBuy: { quoteAmount: args.firstBuy, minMemeOut: memeOut, recipient: input.creator } } : {}),
  };
  const shared = deployment.sharedObjects;
  return draft.venue === "cetus"
    ? { ...common, venue: "cetus", cetus: { config: shared.cetus!.config, pools: shared.cetus!.pools }, tier: { tickSpacing: args.tickSpacing } }
    : { ...common, venue: "bluefin", tier: { tickSpacing: args.tickSpacing, feeRate: args.feeRate } };
}

export async function launchStepTransaction(input: LaunchStepInput): Promise<Transaction> {
  const { deployment, draft } = input;
  if (input.step === "publish_coin") {
    if (input.creatorRecipient === null) throw new LaunchStepError("launch_step_recipient_missing");
    const launchpad = launchpadDeployment(deployment);
    const module = await input.template.bytecode({
      decimals: draft.decimals,
      symbol: draft.symbol,
      name: draft.name.trim(),
      description: draft.description.trim(),
      iconUrl: input.logoUrl,
      burnable: draft.burnable,
      sellBurnBps: String(draft.sell_burn_bps),
      creatorRecipient: input.creatorRecipient,
      launchpadOriginalPackageId: launchpad.originalPackageId,
      coreOriginalPackageId: launchpad.core.originalPackageId,
    });
    const tx = new Transaction();
    const [upgradeCap] = tx.publish({ modules: [module], dependencies: memeDependencies(deployment) });
    tx.moveCall({ target: "0x2::package::make_immutable", arguments: [upgradeCap!] });
    tx.setSenderIfNotSet(input.creator);
    return tx;
  }
  const coin = input.coin;
  if (!coin) throw new LaunchStepError("launch_step_coin_missing");
  if (input.step === "register_currency") {
    const currency = coin.currency;
    if (!("version" in currency)) throw new LaunchStepError("launch_step_currency_ref_missing");
    const tx = registerCurrencyTransaction({ coinType: coin.coin_type, currency: { objectId: currency.object_id, version: currency.version, digest: currency.digest } });
    tx.setSenderIfNotSet(input.creator);
    return tx;
  }
  const builder = new LaunchpadTransactions(launchpadDeployment(deployment), { useGasCoin: !input.sponsored });
  const options = createLaunchOptions({ ...input, coin });
  const routing = input.routing ?? null;
  if (routing && input.postQuantum) throw new LaunchStepError("launch_step_routing_unsupported");
  const tx = routing ? await routedCreateLaunch(builder, options, routing, input) : builder.createLaunch(options);
  if (!routing && input.launchFee) {
    const { treasury, amountMist } = input.launchFee;
    tx.transferObjects([tx.coin({ balance: amountMist, useGasCoin: !input.sponsored })], treasury);
  }
  if (input.postQuantum) {
    tx.moveCall({
      target: "0x2::coin::send_funds",
      typeArguments: [SUI_COIN_TYPE],
      arguments: [tx.coin({ balance: BigInt(input.postQuantum.fee_mist), useGasCoin: !input.sponsored }), tx.pure.address(input.postQuantum.worker)],
    });
  }
  tx.setSenderIfNotSet(input.creator);
  return tx;
}
