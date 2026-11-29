import { fetchQuote } from "@mayanfinance/swap-sdk";
import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";
import { z } from "zod";

import { mayanBridgeOutput } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import {
  bridgeOutApprovalForQuote,
  checkMayanBridgeOutQuote,
  MAYAN_BRIDGE_OUT_GAS_CAP,
  MAYAN_BRIDGE_OUT_INPUTS,
  MAYAN_BRIDGE_OUT_MINIMUM_USDC,
  MAYAN_BRIDGE_OUT_PATH,
  MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS,
  mayanBridgeOutApprovalWire,
  mayanBridgeOutHistory,
  mayanBridgeOutSettlement,
  type MayanBridgeOutQuoteRequest,
  type MayanBridgeOutTerms,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";
import { sponsoredTransactionSchema, type SponsoredTransaction } from "@blast/core/modules/presale/contracts/transaction-responses.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { DEFAULT_TRADE_PROVIDERS, findCetusRoute } from "@blast/core/modules/social/trades/cetus-route.ts";

import { callSocialApi, type SocialApiOptions } from "../social-api.ts";

const result = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), sponsorship: sponsoredTransactionSchema }),
  z.object({ status: z.literal("rate_changed"), approval: mayanBridgeOutApprovalWire }),
  z.object({ status: z.literal("no_route") }),
]);

export async function previewBridgeOut(ask: MayanBridgeOutQuoteRequest, sender: string | null, recipient: string | null, signal: AbortSignal) {
  let amount = BigInt(ask.amountIn64);
  if (ask.from === "SUI") {
    const answer = await findCetusRoute({
      request: { from: MAYAN_BRIDGE_OUT_INPUTS.SUI.contract, target: MAYAN_BRIDGE_OUT_INPUTS.USDC.contract, amount, byAmountIn: true, signal },
      providers: DEFAULT_TRADE_PROVIDERS,
      fee: null,
    });
    if (answer.status === "unavailable") throw new Error("Sui swap rates are unavailable");
    if (answer.status !== "route" || answer.route.amountIn !== amount) return null;
    amount = minOut(answer.route.amountOut, MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS);
  }
  if (amount < MAYAN_BRIDGE_OUT_MINIMUM_USDC) return null;
  signal.throwIfAborted();
  const bridge = { from: "USDC" as const, chain: ask.chain, to: ask.to, amountIn64: amount.toString() };
  const quotes = await fetchQuote({
    fromChain: "sui",
    fromToken: MAYAN_BRIDGE_OUT_INPUTS.USDC.contract,
    toChain: ask.chain,
    toToken: mayanBridgeOutput(ask.chain, ask.to).contract,
    amountIn64: bridge.amountIn64,
    slippageBps: "auto",
    gasDrop: 0,
    swapperAddress: sender ?? undefined,
    destinationAddress: recipient ?? undefined,
  }, { fastMctp: true, mctp: false, swift: false, wormhole: false, shuttle: false, monoChain: false, blink: false, gasless: false });
  signal.throwIfAborted();
  for (const quote of quotes) {
    const facts = checkMayanBridgeOutQuote(quote, bridge, Date.now());
    if (facts) return bridgeOutApprovalForQuote(facts);
  }
  return null;
}

export function prepareBridgeOut(api: SocialApiOptions, terms: MayanBridgeOutTerms, recipientProof: string) {
  return callSocialApi(api, MAYAN_BRIDGE_OUT_PATH, {
    method: "POST",
    body: { ...terms, recipientProof },
  }, result);
}

export function recentBridgeOut(api: SocialApiOptions) {
  return callSocialApi(api, MAYAN_BRIDGE_OUT_PATH, { method: "GET" }, mayanBridgeOutHistory);
}

export function settleBridgeOut(api: SocialApiOptions, reservationId: string) {
  return callSocialApi(api, `${MAYAN_BRIDGE_OUT_PATH}/${encodeURIComponent(reservationId)}/settle`, { method: "POST" }, mayanBridgeOutSettlement);
}

export function sponsoredBridgeOutBytes(sponsorship: SponsoredTransaction, sender: string) {
  try {
    const bytes = fromBase64(sponsorship.transaction_bytes);
    const { V1: data } = bcs.TransactionData.parse(bytes);
    if (!data || data.sender !== sender || !data.kind.ProgrammableTransaction ||
        data.gasData.owner === sender || data.gasData.payment.length !== 0 ||
        BigInt(data.gasData.budget) > MAYAN_BRIDGE_OUT_GAS_CAP || !data.expiration.ValidDuring ||
        sponsorship.expires_at_ms <= Date.now()) return null;
    return { bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
  } catch {
    return null;
  }
}
