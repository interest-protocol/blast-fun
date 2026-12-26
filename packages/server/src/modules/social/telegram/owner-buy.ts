import { getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId } from "@interest-protocol/blast-sdk/launchpad";
import { SIGNATURE_SCHEME_TO_FLAG } from "@mysten/sui/cryptography";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { isValidTransactionDigest, parseStructTag, toBase64 } from "@mysten/sui/utils";
import { isValidTransactionSignature } from "@mysten/sui/verify";

import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { autoTerms, isAutoAmount, legacyAmount, legacyTerms, mist, sameTerms, type AutoTerms } from "./auto-config.ts";
import { gasBudget, prepareTrade } from "./execution.ts";
import { reconcile, reconcileExecution, type Outcome } from "./execution-receipt.ts";
import {
  checkOrder,
  current,
  fresh,
  refresh,
  reviewedMinimum,
  TradeRefusal,
  type ReviewedOrder,
} from "./execution-review.ts";
import { createBlastMarket, type Market } from "./market.ts";


const mainnet = launchpadDeployment(getBlastDeployment("mainnet"));

type Target = Readonly<{ launchId: string; coinType: string }>;

/** Loaded from an owner-confirmed server record. Never deserialize this from the browser. */
export type OwnerBuyIntent = Target &
  Readonly<{
    terms?: AutoTerms;
    id: string;
    approved: true;
    walletId: string;
    walletAddress: string;
    mainAddress: string;
    amount: string;
    output: string;
    minimum: string;
    slippageBps: number;
    expiresAtMs: number;
  }>;

// Atomically authorize this exact owner, wallet, unexpired intent and stored digest
// and mark it submitted once, across all processes, before the network write.
type Claim = (digest: string) => Promise<boolean>;

function ownerSignature(signature: string) {
  if (typeof signature !== "string" || signature.length !== 132) return false;
  const raw = Buffer.from(signature, "base64");
  return (
    raw.length === 97 &&
    raw[0] === SIGNATURE_SCHEME_TO_FLAG.ED25519 &&
    raw.toString("base64") === signature
  );
}

function ensureFresh(order: ReviewedOrder, market: Market) {
  if (!current(order) || !fresh(market)) throw new TradeRefusal("Buy review expired.");
}

/** The target is pinned in trusted server configuration, independent of any chat or URL. */
export function createOwnerBuy(
  baseUrl: string,
  target: Target,
  mode: "review" | "auto" = "review",
  autoAmount = legacyAmount,
  approvedTerms?: AutoTerms,
) {
  const terms = mode === "auto" && approvedTerms ? autoTerms.parse(approvedTerms) : undefined;
  const amount = mode === "auto" ? autoAmount : legacyAmount;
  if (terms ? !isAutoAmount(amount, terms.maxAmount) : amount !== legacyAmount)
    throw new TradeRefusal("Invalid buy amount.");
  const approvedBuyCap = terms ? mist(terms.maxAmount) ?? undefined : undefined;
  const { slippageBps, maxFeeBps } = terms ?? legacyTerms;
  const gasBudgetMist = terms?.gasBudgetMist ?? gasBudget.toString();
  const maxQuoteFeeBps = mode === "auto" ? BigInt(maxFeeBps) : undefined;
  const { coinType, launchId: id } = target;
  if (!COIN_TYPE.test(coinType) || !isSuiAddress(id) || launchId(mainnet, coinType) !== id)
    throw new TradeRefusal("Invalid buy target.");
  const symbol = parseStructTag(coinType).name;
  const markets = createBlastMarket(baseUrl);
  const client = new SuiGrpcClient({
    network: "mainnet",
    baseUrl,
    format: "text",
    fetch: boundedFetch(5_000),
  });

  function quote() {
    return preview(amount);
  }

  async function preview(input: string) {
    if (!isAutoAmount(input)) throw new TradeRefusal("Invalid quote amount.");
    const market = await markets.read(id);
    if (market.coinType !== coinType || market.launchId !== id || market.symbol !== symbol)
      throw new TradeRefusal("Launch changed.");
    const { output, fee } = markets.quote(market, "buy", input);
    const minimum = reviewedMinimum({
      amount: input,
      approvedBuyCap,
      output,
      side: "buy",
      decimals: market.decimals,
      slippageBps,
    });
    return {
      launchId: id,
      coinType,
      symbol,
      decimals: market.decimals,
      amount: input,
      output,
      minimum,
      slippageBps,
      fee,
      gasBudgetMist,
      checkpoint: market.checkpoint,
      asOf: market.asOf,
    };
  }

  function review(intent: OwnerBuyIntent): ReviewedOrder {
    if (
      intent.approved !== true || !sameTerms(intent.terms, terms) ||
      intent.launchId !== id ||
      intent.coinType !== coinType ||
      intent.amount !== amount ||
      intent.slippageBps !== slippageBps ||
      !isSuiAddress(intent.mainAddress) ||
      !isSuiAddress(intent.walletAddress) ||
      intent.mainAddress === intent.walletAddress
    )
      throw new TradeRefusal("Buy approval unavailable.");
    return {
      id: intent.id,
      mode: "live",
      status: "signing",
      digest: null,
      side: "buy",
      launchId: id,
      coinType,
      symbol,
      amount,
      slippageBps,
      output: intent.output,
      minimum: intent.minimum,
      walletId: intent.walletId,
      walletAddress: intent.walletAddress,
      expiresAtMs: intent.expiresAtMs,
    };
  }

  async function build(intent: OwnerBuyIntent) {
    const order = review(intent);
    checkOrder(order, { walletId: intent.walletId, address: intent.walletAddress });
    const trade = await refresh(markets, order, approvedBuyCap);
    if (maxQuoteFeeBps !== undefined) trade.maxQuoteFeeBps = maxQuoteFeeBps;
    const { bytes, digest } = await prepareTrade(client, trade, mode, BigInt(gasBudgetMist), mode === "auto" ? intent.id : undefined);
    ensureFresh(order, trade.market);
    return { bytes, digest, order, trade };
  }

  async function prepare(intent: OwnerBuyIntent) {
    const { bytes, digest } = await build(intent);
    return { bytes: toBase64(bytes), digest, gasBudgetMist };
  }

  async function submit(
    intent: OwnerBuyIntent,
    preparedDigest: string,
    signature: string,
    claim: Claim,
    sessionDeadline: number,
  ): Promise<Outcome> {
    if (!Number.isSafeInteger(sessionDeadline) || Date.now() >= sessionDeadline)
      throw new TradeRefusal("Session expired.");
    if (!isValidTransactionDigest(preparedDigest) || !ownerSignature(signature))
      throw new TradeRefusal("Invalid signed buy.");
    // Re-check the actual coins, gas, quote and deployment. If a single byte
    // changed, require a new review. Never execute transaction bytes from a client.
    const { bytes, digest, order, trade } = await build(intent);
    if (
      digest !== preparedDigest ||
      !(await isValidTransactionSignature(bytes, signature, {
        offline: true,
        address: trade.address,
      }))
    )
      throw new TradeRefusal("Signed buy does not match the review.");
    ensureFresh(order, trade.market);
    if ((await claim(digest)) !== true) throw new TradeRefusal("Buy approval unavailable.");
    if (!current(order) || !fresh(trade.market) || Date.now() >= sessionDeadline)
      return { status: "failed", digest, reason: "Buy review expired before submission." };
    try {
      await client.core.executeTransaction({ transaction: bytes, signatures: [signature] });
    } catch {
      // The node may have accepted it. Only reconcile the already recorded digest.
    }
    return reconcile(client, digest, trade);
  }

  async function receipt(intent: OwnerBuyIntent, digest: string) {
    const order = review(intent);
    const market = await markets.read(id);
    if (market.coinType !== coinType) throw new TradeRefusal("Launch changed.");
    return reconcileExecution(client, { ...order, status: "submitted", digest }, market.decimals, maxQuoteFeeBps, approvedBuyCap);
  }

  return { symbol, preview, quote, prepare, submit, reconcile: receipt };
}
