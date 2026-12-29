import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import {
  defineBlastDeployment,
  launchpadDeployment,
  evaluateProtocolAccess,
  observeDeploymentRuntime,
  type BlastDeploymentInput,
} from "@interest-protocol/blast-sdk/deployments";
import {
  decodeLaunchObject,
  LaunchpadTransactions,
  previewSell,
} from "@interest-protocol/blast-sdk/launchpad";
import { Transaction, type TransactionObjectArgument } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import {
  CURVE_PAYMENT_PATH,
  curvePayoutRequestSchema,
  type CurvePayoutRequest,
  type CurvePayoutBuild,
  curvePaymentRequestSchema,
  type CurvePaymentRequest,
  type CurvePaymentBuild,
  curveSponsorRequestSchema,
  type CurveSponsorRequest,
  type CurveSponsoredBuild,
} from "@blast/core/modules/launchpad-coin/curve-payment.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { configuredSigningChain } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  readSocialJson,
  type SocialRouteKit,
  type SocialCaller,
} from "@blast/server/modules/social/route-kit/route.ts";
import { socialInput } from "@blast/server/modules/social/route-kit/validation.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { sharedSocialRouteKit } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { sponsorService } from "@blast/server/modules/sponsor/runtime.ts";
import type { SponsorKindRequest } from "@blast/server/modules/sponsor/service.ts";
import type { SponsorCaller } from "@blast/server/modules/sponsor/caller.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { SponsorResponse } from "@blast/core/modules/presale/contracts/web-api.ts";
import { isStaleDaoRoute } from "./aftermath.ts";
import type { TradeRouter } from "./aggregator.ts";
import type { TradeChain } from "./chain.ts";
import { openTradeQuote, type SealedTradeQuote } from "./quote-token.ts";
import {
  socialTradeChain,
  socialTradeQuoteKey,
  socialTradeRouter,
} from "./runtime.ts";

type Dependencies = Readonly<{
  chain: TradeChain;
  router: TradeRouter;
  quoteKey: Buffer;
  manifest: BlastDeploymentInput;
  mode: "production" | "non-production";
  now: number;
  useGasCoin?: boolean;
}>;

/** Swap X into the curve's Quote and buy in one PTB; unused Quote returns to its owner. */
export async function buildRoutedCurveBuy(
  dependencies: Dependencies,
  input: CurvePaymentRequest,
  accountId: string,
  sender: string,
): Promise<CurvePaymentBuild> {
  const { chain, router, now } = dependencies;
  const quote = openTradeQuote(dependencies.quoteKey, input.quote_id);
  if (
    !quote ||
    quote.accountId !== accountId ||
    quote.sender !== sender ||
    quote.expiresAtMs <= now ||
    quote.issuedAtMs > now ||
    quote.minOut <= 0n ||
    quote.blastFeeBps !== (router.fee?.bps ?? 0) ||
    isStaleDaoRoute(quote.route)
  )
    throw new SocialRouteError("invalid_request");
  const { deployment, launch } = await liveCurve(dependencies, input.launch_id);
  if (
    launch.lifecycle !== "Live" ||
    quote.outCoin !== launch.quoteType ||
    quote.inCoin === quote.outCoin
  )
    throw new SocialRouteError("invalid_request");
  if ((await chain.balance(sender, quote.inCoin)) < quote.amountIn)
    throw new SocialRouteError("insufficient_balance");
  const tx = new Transaction();
  tx.setSender(sender);
  const payment = tx.coin({
    type: quote.inCoin,
    balance: quote.amountIn,
    useGasCoin: dependencies.useGasCoin ?? true,
  });
  const { bought, change } = await appendCurveBuy(tx, {
    deployment, launch, router, payment, quote, minMemeOut: BigInt(input.min_meme_out),
  });
  tx.transferObjects([...change, bought], sender);
  const kind = await tx.build({
    client: chain.client,
    onlyTransactionKind: true,
  });
  return {
    launch_id: input.launch_id,
    sender,
    quote_type: launch.quoteType,
    quote_amount: quote.minOut.toString(),
    payment_type: quote.inCoin,
    payment_amount: quote.amountIn.toString(),
    min_meme_out: input.min_meme_out,
    expires_at_ms: quote.expiresAtMs,
    transaction_kind_bytes: toBase64(kind),
  };
}

/**
 * Buys on the curve with `payment`, which `quote` first swaps into the curve's quote coin when it is another one. The
 * buy spends exactly what the swap guarantees, so `change`, all in the quote coin, goes back to the owner.
 */
export async function appendCurveBuy(tx: Transaction, { deployment, launch, router, payment, quote, minMemeOut }: Readonly<{
  deployment: Awaited<ReturnType<typeof signingDeployment>>;
  launch: Awaited<ReturnType<typeof readLiveLaunch>>;
  router: TradeRouter;
  payment: TransactionObjectArgument;
  quote: Pick<SealedTradeQuote, "route" | "slippageBps" | "minOut"> | null;
  minMemeOut: bigint;
}>): Promise<Readonly<{ bought: TransactionObjectArgument; change: readonly TransactionObjectArgument[] }>> {
  const swapped = quote ? await router.appendSwap(tx, quote.route, payment, quote.slippageBps) : null;
  const quoteCoin = swapped && quote ? tx.splitCoins(swapped, [tx.pure.u64(quote.minOut)])[0]! : payment;
  const bought = tx.add(new LaunchpadTransactions(launchpadDeployment(deployment)).call.buy({
    memeType: launch.memeType,
    quoteType: launch.quoteType,
    launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion },
    quoteCoin,
    minMemeOut,
  }));
  return { bought: bought[0]!, change: [...(swapped ? [swapped] : []), bought[1]!] };
}

/** The mainnet deployment, once its contracts accept signed transactions. */
export async function signingDeployment({ chain, manifest, mode }: Pick<Dependencies, "chain" | "manifest" | "mode">) {
  const deployment = defineBlastDeployment(manifest);
  if (deployment.network !== "mainnet")
    throw new SocialRouteError("service_unavailable");
  const runtime = await observeDeploymentRuntime(chain.client, deployment);
  if (evaluateProtocolAccess({ manifest: deployment, mode, runtime }).signing !== "enabled")
    throw new SocialRouteError("service_unavailable");
  return deployment;
}

/** The launch as it stands, on a curve that still trades. */
export async function readLiveLaunch(chain: TradeChain, deployment: Awaited<ReturnType<typeof signingDeployment>>, launchId: string) {
  const { object } = await chain.client.core.getObject({
    objectId: launchId,
    include: { content: true },
  });
  if (object.owner.$kind !== "Shared")
    throw new SocialRouteError("invalid_request");
  const launch = decodeLaunchObject(
    {
      objectId: object.objectId,
      initialSharedVersion: object.owner.Shared.initialSharedVersion,
      mutable: true,
      type: object.type,
      content: object.content,
    },
    deployment.packages.launchpad.originalPackageId,
  );
  if (launch.lifecycle !== "Live") throw new SocialRouteError("invalid_request");
  return launch;
}

async function liveCurve(dependencies: Pick<Dependencies, "chain" | "manifest" | "mode">, launchId: string) {
  const deployment = await signingDeployment(dependencies);
  return { deployment, launch: await readLiveLaunch(dependencies.chain, deployment, launchId) };
}

/** Convert the entire curve output before transferring the selected payout to the owner. */
export async function buildRoutedCurveSale(
  dependencies: Omit<Dependencies, "quoteKey" | "useGasCoin">,
  input: CurvePayoutRequest,
  sender: string,
  signal?: AbortSignal,
): Promise<CurvePayoutBuild> {
  const { chain, router, now } = dependencies;
  const { deployment, launch } = await liveCurve(dependencies, input.launch_id);
  const memeType = normalizeStructTag(input.meme_type);
  const payoutType = SOCIAL_TRADE_BASE_COINS[input.payout];
  if (launch.memeType !== memeType || launch.quoteType === payoutType || memeType === payoutType)
    throw new SocialRouteError("invalid_request");

  const amount = BigInt(input.amount);
  if (await chain.balance(sender, memeType) < amount) throw new SocialRouteError("insufficient_balance");
  const expectedQuote = previewSell(launch, amount, launch.sellBurnBps).quoteOutNet;
  if (expectedQuote <= 0n) throw new SocialRouteError("invalid_request");
  const route = await router.findRoute({ from: launch.quoteType, target: payoutType, amount: expectedQuote, byAmountIn: true, signal });
  if (route.status !== "route" || route.route.amountIn !== expectedQuote || route.route.amountOut <= 0n)
    throw new SocialRouteError("service_unavailable");

  const tx = new Transaction();
  tx.setSender(sender);
  const memeCoin = tx.coin({ type: memeType, balance: amount, useGasCoin: false });
  const sdk = new LaunchpadTransactions(launchpadDeployment(deployment));
  const quoteCoin = tx.add(sdk.call.sell({
    launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion },
    memeType,
    quoteType: launch.quoteType,
    memeCoin,
    minQuoteOut: minOut(expectedQuote, input.slippage_bps),
  }));
  const payout = await router.appendSwap(tx, route.route, quoteCoin, input.slippage_bps);
  const minimumPayout = minOut(route.route.amountOut, input.slippage_bps);
  // The swap scales its own minimum to what the curve gave, so hold the payout to the amount this answer names.
  const [least] = tx.splitCoins(payout, [tx.pure.u64(minimumPayout)]);
  tx.mergeCoins(payout, [least!]);
  tx.transferObjects([payout], sender);
  const kind = await tx.build({ client: chain.client, onlyTransactionKind: true });
  return {
    launch_id: input.launch_id,
    sender,
    meme_type: memeType,
    payout_type: payoutType,
    amount: input.amount,
    slippage_bps: input.slippage_bps,
    minimum_payout: minimumPayout.toString(),
    expires_at_ms: now + 20_000,
    transaction_kind_bytes: toBase64(kind),
  };
}

async function sponsorCurveTrade(sponsor: (request: SponsorKindRequest) => Promise<SponsorResponse>, request: SponsorKindRequest) {
  try {
    return await sponsor(request);
  } catch (error) {
    if (error instanceof PresaleRouteError && (error.code === "budget_exceeded" || error.code === "rate_limited"))
      throw new SocialRouteError("sponsorship_unavailable");
    if (error instanceof PresaleRouteError && error.code === "dry_run_failed") throw new SocialRouteError("dry_run_failed");
    throw error;
  }
}

export async function buildSponsoredCurveTrade(
  dependencies: Dependencies & { sponsor(request: SponsorKindRequest): Promise<SponsorResponse> },
  input: CurveSponsorRequest,
  accountId: string,
  sender: string,
  caller: SponsorCaller,
  ip: string,
  signal?: AbortSignal,
): Promise<CurveSponsoredBuild> {
  let kind: Uint8Array;
  let expiresAtMs = Number.POSITIVE_INFINITY;
  if (input.quote_id) {
    const routed = await buildRoutedCurveBuy({ ...dependencies, useGasCoin: false }, {
      launch_id: input.launch_id, quote_id: input.quote_id, min_meme_out: input.min_out,
    }, accountId, sender);
    if (routed.payment_amount !== input.amount) throw new SocialRouteError("invalid_request");
    kind = fromBase64(routed.transaction_kind_bytes);
    expiresAtMs = routed.expires_at_ms;
  } else {
    const { deployment, launch } = await liveCurve(dependencies, input.launch_id);
    const amount = BigInt(input.amount);
    const coinType = input.direction === "buy" ? launch.quoteType : launch.memeType;
    if (await dependencies.chain.balance(sender, coinType) < amount) throw new SocialRouteError("insufficient_balance");
    const sdk = new LaunchpadTransactions(launchpadDeployment(deployment));
    const args = {
      launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion, mutable: true as const },
      memeType: launch.memeType, quoteType: launch.quoteType, recipient: sender,
    };
    const tx = input.direction === "buy"
      ? sdk.buy({ ...args, quoteAmount: amount, minMemeOut: BigInt(input.min_out), useGasCoin: false })
      : sdk.sell({ ...args, memeAmount: amount, minQuoteOut: BigInt(input.min_out) });
    tx.setSender(sender);
    kind = await tx.build({ client: dependencies.chain.client, onlyTransactionKind: true });
  }
  // The sponsor enforces the IP request rate and open-reservation limit.
  const sponsored = await sponsorCurveTrade(dependencies.sponsor, { caller, presaleId: null, sender, kindBytes: kind, intent: "trade", ip, signal });
  return { ...sponsored, expires_at_ms: Math.min(expiresAtMs, sponsored.expires_at_ms), transaction_kind_bytes: toBase64(kind) };
}

export function createCurveBuyRoute(
  dependencies: Readonly<{
    kit: SocialRouteKit;
    blastWallet(caller: SocialCaller): Promise<string | null>;
    build(
      input: CurvePaymentRequest,
      accountId: string,
      sender: string,
    ): Promise<CurvePaymentBuild>;
    payout?(input: CurvePayoutRequest, sender: string, caller: SocialCaller, ip: string, signal: AbortSignal): Promise<CurvePayoutBuild>;
    /** Blast's gas pool pays for a Privy embedded wallet and a wallet session alike (owner ruling 2026-11-20). */
    sponsor?(input: CurveSponsorRequest, accountId: string, sender: string, caller: SocialCaller, ip: string, signal: AbortSignal): Promise<CurveSponsoredBuild>;
  }>,
) {
  return dependencies.kit.route(
    {
      name: `POST ${CURVE_PAYMENT_PATH}`,
      auth: "account",
      account: "required",
      bucket: "social_commit",
      cache: "private",
    },
    async (context) => {
      const body = await readSocialJson(context.request, ["launch_id"], ["quote_id", "min_meme_out", "sponsor", "direction", "amount", "min_out", "wallet_pays_gas", "payout", "meme_type", "slippage_bps"]);
      if (body.payout !== undefined) {
        const input = socialInput(curvePayoutRequestSchema, body);
        if (!dependencies.payout) throw new SocialRouteError("service_unavailable");
        const wallet = await dependencies.blastWallet(context.caller!);
        if (!wallet) throw new SocialRouteError("blast_wallet_missing");
        return context.json(await dependencies.payout(input, normalizeSuiAddress(wallet), context.caller!, context.client.rateKey, context.request.signal));
      }
      const input = socialInput(body.sponsor === true ? curveSponsorRequestSchema : curvePaymentRequestSchema, body);
      const wallet = await dependencies.blastWallet(context.caller!);
      if (!wallet) throw new SocialRouteError("blast_wallet_missing");
      if ("sponsor" in input) {
        if (!dependencies.sponsor) throw new SocialRouteError("unauthorized");
        return context.json(await dependencies.sponsor(input, context.account!.account_id, normalizeSuiAddress(wallet), context.caller!, context.client.rateKey, context.request.signal));
      }
      const accountId = context.account!.account_id;
      return context.json(
        await dependencies.build(input, accountId, normalizeSuiAddress(wallet)),
        200,
      );
    },
  );
}

export const routedCurveBuy = (request: Request, client: ClientAddress) =>
  createCurveBuyRoute({
    kit: sharedSocialRouteKit(),
    blastWallet: blastWalletOf,
    async build(input, accountId, sender) {
      const config = configuredSigningChain();
      if (!config) throw new SocialRouteError("service_unavailable");
      return buildRoutedCurveBuy(
        {
          chain: socialTradeChain(),
          router: socialTradeRouter(),
          quoteKey: socialTradeQuoteKey(),
          manifest: config.manifest,
          mode: config.mode,
          now: Date.now(),
          useGasCoin: input.wallet_pays_gas === true,
        },
        input,
        accountId,
        sender,
      );
    },
    async payout(input, sender, caller, ip, signal) {
      const config = configuredSigningChain();
      if (!config) throw new SocialRouteError("service_unavailable");
      const built = await buildRoutedCurveSale({
        chain: socialTradeChain(), router: socialTradeRouter(),
        manifest: config.manifest, mode: config.mode, now: Date.now(),
      }, input, sender, signal);
      if (!input.sponsor) return built;
      const sponsored = await sponsorCurveTrade(request => sponsorService().sponsor(request), {
        caller, presaleId: null, sender, kindBytes: fromBase64(built.transaction_kind_bytes), intent: "trade", ip, signal,
      });
      return { ...built, sponsored: { ...sponsored, transaction_kind_bytes: built.transaction_kind_bytes } };
    },
    async sponsor(input, accountId, sender, caller, ip, signal) {
      const config = configuredSigningChain();
      if (!config) throw new SocialRouteError("service_unavailable");
      return buildSponsoredCurveTrade({
        chain: socialTradeChain(), router: socialTradeRouter(), quoteKey: socialTradeQuoteKey(),
        manifest: config.manifest, mode: config.mode, now: Date.now(),
        sponsor: request => sponsorService().sponsor(request),
      }, input, accountId, sender, caller, ip, signal);
    },
  })(request, client);
