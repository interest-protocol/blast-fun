import { verifyQuoteSignature } from "@defuse-protocol/one-click-sdk-typescript";
import { z } from "zod";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CampaignBinding } from "@blast/core/modules/robinhood/campaign.ts";

// Pin asset IDs, never a symbol search. Receive native ETH and wrap the LP share on chain 4663.
const SUI_USDC = "nep141:sui-c1b81ecaf27933252d31a963bc5e9458f13c18ce.omft.near";
const ROBINHOOD_ETH = "nep141:hood.omft.near";
const SLIPPAGE_BPS = 50;
const MAX_AGE_MS = 15_000;

export type EthLeg = Readonly<{
  // Independently approved Robinhood worker and minimum for this exact input.
  // Read WETH9() from the independently verified V3 position manager on the destination.
  chainId: number;
  wrappedNative: string;
  recipient: string;
  minimumWei: bigint;
}>;

function evmAddress(value: string) {
  return /^0x[0-9a-f]{40}$/.test(value) && BigInt(value) !== 0n;
}

export function supportsLaunch(binding: CampaignBinding, leg: EthLeg) {
  return binding.payment.type === USDC_COIN_TYPE && binding.payment.decimals === 6 &&
    leg.chainId === 4663 && evmAddress(leg.wrappedNative) && binding.quoteToken === leg.wrappedNative &&
    binding.budget.liquidity >= 2n &&
    /^0x[0-9a-f]{64}$/.test(binding.worker) && BigInt(binding.worker) !== 0n &&
    evmAddress(leg.recipient) && leg.minimumWei > 0n;
}

function requestFor(binding: CampaignBinding, leg: EthLeg, start: number) {
  if (!supportsLaunch(binding, leg)) throw new RangeError("Unsupported Robinhood funding route");
  return {
    dry: true, swapType: "EXACT_INPUT", slippageTolerance: SLIPPAGE_BPS,
    originAsset: SUI_USDC, depositType: "ORIGIN_CHAIN", destinationAsset: ROBINHOOD_ETH,
    amount: String(binding.budget.liquidity / 2n),
    refundTo: binding.worker, refundType: "ORIGIN_CHAIN",
    recipient: leg.recipient, recipientType: "DESTINATION_CHAIN",
    deadline: new Date(start + 15 * 60_000).toISOString(), quoteWaitingTimeMs: 5000,
  } as const;
}

const atoms = z.string().regex(/^[1-9][0-9]{0,77}$/);
const envelope = z.looseObject({
  signature: z.string().max(128), timestamp: z.iso.datetime(),
  quoteRequest: z.looseObject({ appFees: z.array(z.unknown()).max(0).optional() }),
  quote: z.looseObject({
    amountIn: atoms, minAmountIn: atoms, amountOut: atoms, minAmountOut: atoms,
    depositAddress: z.never().optional(),
  }),
});

function checkQuote(raw: unknown, request: ReturnType<typeof requestFor>, start: number, now: number) {
  const data = envelope.parse(raw);
  const echoed: Record<string, unknown> = data.quoteRequest;
  // The SDK expects the complete wire type. Verify before projecting any usable amounts.
  if (!verifyQuoteSignature(data as unknown as Parameters<typeof verifyQuoteSignature>[0]) ||
      !Object.entries(request).every(([key, value]) => echoed[key] === value)) {
    throw new Error("Unverified NEAR Intents response");
  }
  const timestamp = Date.parse(data.timestamp);
  const expiresMs = Math.min(timestamp, start) + MAX_AGE_MS;
  if (!Number.isSafeInteger(timestamp) || timestamp > now + 5000 || now < start || now >= expiresMs) {
    throw new Error("Stale NEAR Intents response");
  }
  const quote = data.quote;
  const expectedWei = BigInt(quote.amountOut);
  const minimumWei = BigInt(quote.minAmountOut);
  if (quote.amountIn !== request.amount || quote.minAmountIn !== request.amount ||
      minimumWei > expectedWei || minimumWei < expectedWei * BigInt(10_000 - SLIPPAGE_BPS) / 10_000n) {
    throw new Error("Invalid NEAR Intents amounts");
  }
  return { expectedWei, minimumWei, expiresMs };
}

async function readQuote(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Missing NEAR Intents response");
  let remaining = 32_768;
  const limited = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw new RangeError("Oversized NEAR Intents response");
      controller.enqueue(chunk);
    },
  }));
  return new Response(limited).json();
}

/** A signed dry quote is a price indication only. It never advances the delivery receipt. */
export async function quoteEthLeg(
  binding: CampaignBinding, leg: EthLeg, signal: AbortSignal,
  options: { fetch?: typeof fetch; clock?: () => number } = {},
) {
  const clock = options.clock ?? Date.now;
  const start = clock();
  const request = requestFor(binding, leg, start);
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  timeout.throwIfAborted();
  const response = await (options.fetch ?? fetch)("https://1click.chaindefuser.com/v0/quote", {
    method: "POST", redirect: "error", headers: { "content-type": "application/json" },
    body: JSON.stringify(request), signal: timeout,
  });
  if (!response.ok) throw new Error("NEAR Intents quote unavailable");
  const raw = await readQuote(response);
  timeout.throwIfAborted();
  const quote = checkQuote(raw, request, start, clock());
  if (quote.minimumWei < leg.minimumWei) throw new RangeError("ETH below the launch minimum");
  const usdcAtoms = BigInt(request.amount);
  return { ...quote, campaignId: binding.campaignId, recipient: leg.recipient,
    usdcAtoms, memePurchaseAtoms: binding.budget.liquidity - usdcAtoms };
}
