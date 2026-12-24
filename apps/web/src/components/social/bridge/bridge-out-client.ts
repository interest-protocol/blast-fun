import { checkSdkVersionSupport, generateFetchQuoteUrlAndBody, type Quote } from "@mayanfinance/swap-sdk";
import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";
import { z } from "@blast/core/lib/zod.ts";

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
  mayanBridgeOutQuoteDisplay,
  mayanBridgeOutSettlement,
  type MayanBridgeOutQuoteRequest,
  type MayanBridgeOutTerms,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";
import { sponsoredTransactionSchema, type SponsoredTransaction } from "@blast/core/modules/presale/contracts/transaction-responses.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { DEFAULT_TRADE_PROVIDERS, findCetusRoute } from "@blast/core/modules/social/trades/cetus-route.ts";

import { callSocialApi, type SocialApiOptions } from "../social-api.ts";

const quoteEnvelope = z.object({
  minimumSdkVersion: z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative()]),
  quotes: z.array(z.custom<Quote>((value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value))),
});
const MAYAN_QUOTE_TIMEOUT_MS = 8_000;

const result = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), sponsorship: sponsoredTransactionSchema }),
  z.object({ status: z.literal("rate_changed"), approval: mayanBridgeOutApprovalWire, display: mayanBridgeOutQuoteDisplay.optional() }),
  z.object({ status: z.literal("no_route") }),
]);

/** The supported browser floor includes versions without AbortSignal.any(). */
export function bridgeOutAbort(signals: readonly AbortSignal[], timeoutMs?: number) {
  const controller = new AbortController();
  const abort = (event: Event) => controller.abort((event.currentTarget as AbortSignal).reason);
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", abort, { once: true });
  }
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
    controller.abort(new DOMException("Mayan quote timed out", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    release() {
      clearTimeout(timer);
      for (const signal of signals) signal.removeEventListener("abort", abort);
    },
  };
}

export class BridgeMinimumError extends Error {
  readonly minimumUsdc: number;

  constructor(minimumUsdc: number) {
    super("Below the bridge minimum");
    this.minimumUsdc = minimumUsdc;
  }
}

async function readMayanQuotes(url: string, body: string, parent: AbortSignal) {
  const request = bridgeOutAbort([parent], MAYAN_QUOTE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      redirect: "error",
      signal: request.signal,
    });
    if (response.status === 400 || response.status === 422) {
      const failure = z.object({
        code: z.string(), data: z.object({ minAmountIn: z.number().positive() }).optional(),
      }).safeParse(await response.json());
      if (failure.success && failure.data.code === "ROUTE_NOT_FOUND") return [];
      if (failure.success && failure.data.code === "AMOUNT_TOO_SMALL" && failure.data.data) {
        throw new BridgeMinimumError(failure.data.data.minAmountIn);
      }
    }
    if (!response.ok) throw new Error("Mayan quote request failed");
    const envelope = quoteEnvelope.parse(await response.json());
    if (!checkSdkVersionSupport(envelope.minimumSdkVersion)) throw new Error("Mayan quote SDK version is unsupported");
    return envelope.quotes;
  } finally {
    request.release();
  }
}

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
  if (amount < MAYAN_BRIDGE_OUT_MINIMUM_USDC) throw new BridgeMinimumError(Number(MAYAN_BRIDGE_OUT_MINIMUM_USDC) / 10 ** MAYAN_BRIDGE_OUT_INPUTS.USDC.decimals);
  signal.throwIfAborted();
  const bridge = { from: "USDC" as const, chain: ask.chain, to: ask.to, amountIn64: amount.toString() };
  const { url, body } = generateFetchQuoteUrlAndBody({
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
  const quotes = await readMayanQuotes(url, body, signal);
  for (const quote of quotes) {
    const facts = checkMayanBridgeOutQuote(quote, bridge, Date.now());
    if (facts) return { approval: bridgeOutApprovalForQuote(facts), display: mayanBridgeOutQuoteDisplay.parse(quote) };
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
        BigInt(data.gasData.budget) > MAYAN_BRIDGE_OUT_GAS_CAP || !data.expiration.ValidDuring) return null;
    return { bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
  } catch {
    return null;
  }
}
