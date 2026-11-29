import { z } from "zod";

import { exactAtoms, exactNumber, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

const SUI_TYPE = "0x2::sui::SUI";
const ETH_NATIVE = "0x0000000000000000000000000000000000000000";
const ETH_USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const SUI_USDC_CURRENCY = "0x75cfbbf8c962d542e99a1d15731e6069f60a00db895407785b15d14f606f2b4a";
const U64_MAX = (1n << 64n) - 1n;
// The verified Ethereum FastMCTP.redeem caps its protocol fee at 100 bps.
// https://repo.sourcify.dev/contracts/full_match/1/0xC1062b7C5Dc8E4B1Df9F200fe360Cdc0eD6e7741/
const ETHEREUM_REDEEM_MAX_PROTOCOL_BPS = 100n;

export const MAYAN_BRIDGE_OUT_INPUTS = {
  SUI: { contract: SUI_TYPE, decimals: 9 },
  USDC: { contract: USDC_COIN_TYPE, decimals: 6 },
} as const;

export const MAYAN_BRIDGE_OUT_OUTPUTS = {
  ETH: { contract: ETH_NATIVE, decimals: 18 },
  USDC: { contract: ETH_USDC, decimals: 6 },
} as const;

const amountAtoms = z.string().regex(/^[1-9][0-9]{0,19}$/).pipe(z.string().refine((value) => BigInt(value) <= U64_MAX));
export const mayanBridgeOutQuoteRequest = z.strictObject({
  from: z.enum(["SUI", "USDC"]),
  to: z.enum(["ETH", "USDC"]),
  amountIn64: amountAtoms,
});
export type MayanBridgeOutQuoteRequest = z.infer<typeof mayanBridgeOutQuoteRequest>;

const asset = z.object({
  contract: z.string(),
  chainId: z.number().int(),
  wChainId: z.number().int(),
  decimals: z.number().int(),
});

const atoms = z.string().regex(/^(0|[1-9][0-9]{0,29})$/);
const quoteFacts = z.object({
  type: z.literal("FAST_MCTP"),
  fromChain: z.literal("sui"),
  toChain: z.literal("ethereum"),
  fromToken: asset,
  toToken: asset,
  effectiveAmountIn64: amountAtoms,
  hasAuction: z.boolean(),
  deadline64: z.string().regex(/^[1-9][0-9]{0,11}$/),
  gasless: z.literal(false),
  gasDrop: z.literal(0),
  bridgeFee: z.literal(0),
  referrerBps: z.literal(0).optional(),
  slippageBps: z.number().int().min(0).max(500),
  fastMctpInputContract: z.literal(USDC_COIN_TYPE),
  fastMctpInputCurrencyId: z.literal(SUI_USDC_CURRENCY),
  circleMaxFee64: atoms,
  redeemRelayerFee: z.number().nonnegative(),
  refundRelayerFee64: atoms.nullish(),
  minMiddleAmount: z.number().positive().optional(),
  minAmountOut: z.number().nonnegative(),
  minReceivedBaseUnits: atoms,
});

/** A minimum in Ethereum token base units. Fee and intermediate amount use USDC atoms. */
export type MayanBridgeOutQuote = Readonly<{
  minimumOut: bigint;
  minimumUsdcInTransit: bigint;
  refundFeeUsdc: bigint | null;
  minimumRefundUsdc: bigint | null;
}>;

export type MayanBridgeOutApproval = Readonly<{
  minimumOut: bigint;
  maximumRefundFeeUsdc: bigint | null;
  minimumRefundUsdc: bigint | null;
}>;

export function staysWithinBridgeOutApproval(quote: MayanBridgeOutQuote, approval: MayanBridgeOutApproval): boolean {
  if (quote.minimumOut < approval.minimumOut) return false;
  if (quote.refundFeeUsdc === null || quote.minimumRefundUsdc === null) {
    return approval.maximumRefundFeeUsdc === null && approval.minimumRefundUsdc === null;
  }
  return approval.maximumRefundFeeUsdc !== null && quote.refundFeeUsdc <= approval.maximumRefundFeeUsdc &&
    approval.minimumRefundUsdc !== null && quote.minimumRefundUsdc >= approval.minimumRefundUsdc;
}

function floorAtoms(value: number, decimals: number): bigint | null {
  const checked = exactNumber(value);
  return checked ? unitsAt(checked, decimals, "floor") : null;
}

function minimumUsdcInTransit(quote: z.infer<typeof quoteFacts>, from: MayanBridgeOutQuoteRequest["from"]): bigint | null {
  if (from === "USDC") return BigInt(quote.effectiveAmountIn64);
  return quote.minMiddleAmount === undefined ? null : floorAtoms(quote.minMiddleAmount, 6);
}

/**
 * Verify the route and derive a floor no higher than its on-chain instructions.
 * Mayan 16.1.0 encodes an auction minimum with at most 8 decimals. A direct
 * USDC bridge signs the intermediate amount and relayer and Circle fees.
 * Round the relayer fee up and allow the largest protocol fee redeem can take.
 */
export function checkMayanBridgeOutQuote(raw: unknown, ask: MayanBridgeOutQuoteRequest, now: number): MayanBridgeOutQuote | null {
  const parsed = quoteFacts.safeParse(raw);
  if (!parsed.success) return null;
  const quote = parsed.data;
  const { fromToken, toToken } = quote;
  const input = MAYAN_BRIDGE_OUT_INPUTS[ask.from];
  const output = MAYAN_BRIDGE_OUT_OUTPUTS[ask.to];
  if (fromToken.chainId !== 1999 || fromToken.wChainId !== 21 || fromToken.contract !== input.contract || fromToken.decimals !== input.decimals ||
      toToken.chainId !== 1 || toToken.wChainId !== 2 || toToken.contract.toLowerCase() !== output.contract || toToken.decimals !== output.decimals ||
      quote.effectiveAmountIn64 !== ask.amountIn64 || quote.hasAuction !== (ask.to === "ETH")) return null;
  // Keep a minute for the confirmation and source-chain submission.
  if (Number(quote.deadline64) * 1000 <= now + 60_000) return null;

  const inTransit = minimumUsdcInTransit(quote, ask.from);
  const promised = exactAtoms(quote.minReceivedBaseUnits, output.decimals);
  if (inTransit === null || inTransit <= 0n || inTransit > U64_MAX || !promised || promised.n === 0n) return null;

  let floor: bigint;
  let refundFeeUsdc: bigint | null = null;
  let minimumRefundUsdc: bigint | null = null;
  const circleFee = BigInt(quote.circleMaxFee64);
  if (quote.hasAuction) {
    const signed = floorAtoms(quote.minAmountOut, 8);
    const refund = BigInt(quote.refundRelayerFee64 ?? "0");
    if (signed === null || signed > U64_MAX || refund <= 0n || refund + circleFee >= inTransit) return null;
    floor = signed * 10n ** BigInt(output.decimals - 8);
    refundFeeUsdc = refund;
    minimumRefundUsdc = inTransit - circleFee - refund;
  } else {
    const redeem = exactNumber(quote.redeemRelayerFee);
    if (!redeem) return null;
    const whole = unitsAt(redeem, 6, "floor");
    const relayerFee = redeem.n === unitsAt({ n: whole, scale: 6 }, redeem.scale, "floor") ? whole : whole + 1n;
    const beforeProtocolFee = inTransit - relayerFee - circleFee;
    const protocolFee = beforeProtocolFee * ETHEREUM_REDEEM_MAX_PROTOCOL_BPS / 10_000n;
    floor = beforeProtocolFee - protocolFee;
  }
  if (floor <= 0n) return null;
  return {
    minimumOut: floor < promised.n ? floor : promised.n,
    minimumUsdcInTransit: inTransit,
    refundFeeUsdc,
    minimumRefundUsdc,
  };
}

export const MAYAN_BRIDGE_OUT_PATH = "/api/social/me/mayan-bridge-out";
export const MAYAN_BRIDGE_OUT_SETTLE_PATH = "/api/social/me/mayan-bridge-out/:reservation_id/settle";
export const MAYAN_BRIDGE_OUT_DEV_ORIGIN = "https://dev.blast.fun";
export const MAYAN_BRIDGE_OUT_GAS_CAP = 150_000_000n;
export const MAYAN_BRIDGE_OUT_APPROVAL_MS = 120_000;
export const MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS = 60_000;
export const MAYAN_BRIDGE_OUT_SOURCE_SLIPPAGE_BPS = 100;
export const MAYAN_BRIDGE_OUT_MINIMUM_USDC = 1_000_000n;

const evmAddress = z.string().regex(/^0x[0-9a-f]{40}$/);
const sourceAddress = z.string().regex(/^0x[0-9a-f]{64}$/);
export const mayanBridgeOutApprovalWire = z.strictObject({
  minimumOut: atoms.refine((value) => value !== "0"),
  maximumRefundFeeUsdc: atoms.nullable(),
  minimumRefundUsdc: atoms.nullable(),
});
const terms = z.strictObject({
  ask: mayanBridgeOutQuoteRequest,
  approval: mayanBridgeOutApprovalWire,
  idempotencyKey: z.uuidv4(),
  sender: sourceAddress,
  recipient: evmAddress,
  expiresAtMs: z.int().positive(),
});
export const mayanBridgeOutPrepare = terms.extend({ recipientProof: z.string().regex(/^0x[0-9a-fA-F]{130}$/) });
export type MayanBridgeOutTerms = z.infer<typeof terms>;

export function bridgeOutApprovalFromWire(wire: z.infer<typeof mayanBridgeOutApprovalWire>): MayanBridgeOutApproval {
  return {
    minimumOut: BigInt(wire.minimumOut),
    maximumRefundFeeUsdc: wire.maximumRefundFeeUsdc === null ? null : BigInt(wire.maximumRefundFeeUsdc),
    minimumRefundUsdc: wire.minimumRefundUsdc === null ? null : BigInt(wire.minimumRefundUsdc),
  };
}

export function bridgeOutApprovalForQuote(facts: MayanBridgeOutQuote) {
  return {
    minimumOut: facts.minimumOut.toString(),
    maximumRefundFeeUsdc: facts.refundFeeUsdc?.toString() ?? null,
    minimumRefundUsdc: facts.minimumRefundUsdc?.toString() ?? null,
  };
}

/** The destination wallet signs this Ethereum message to prove it controls the address. */
export function mayanBridgeOutMessage({ ask, sender, recipient, approval, idempotencyKey, expiresAtMs }: MayanBridgeOutTerms): string {
  const send = exactText({ n: BigInt(ask.amountIn64), scale: MAYAN_BRIDGE_OUT_INPUTS[ask.from].decimals });
  const receive = exactText({ n: BigInt(approval.minimumOut), scale: MAYAN_BRIDGE_OUT_OUTPUTS[ask.to].decimals });
  const usdc = (value: string | null) => value === null ? "none" : `${exactText({ n: BigInt(value), scale: 6 })} USDC`;
  return [
    "dev.blast.fun wants to verify your Ethereum wallet for a bridge.",
    "",
    `Ethereum wallet: ${recipient}`,
    `Blast wallet: ${sender}`,
    `Send: ${send} ${ask.from}`,
    `Receive at least: ${receive} ${ask.to}`,
    `Refund minimum: ${usdc(approval.minimumRefundUsdc)}`,
    `Refund fee limit: ${usdc(approval.maximumRefundFeeUsdc)}`,
    `Expires: ${new Date(expiresAtMs).toISOString()}`,
    `Request: ${idempotencyKey}`,
  ].join("\n");
}

const digest = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{43,44}$/);
export const mayanBridgeOutReceipt = z.object({
  digest,
  reservationId: z.uuidv4(),
  expiresAtMs: z.int().positive(),
});
export const mayanBridgeOutSettlement = z.object({
  digest,
  state: z.enum(["reserved", "submitted", "unconfirmed", "expired", "executed", "failed_execution"]),
  canAcknowledge: z.boolean(),
});
export const mayanBridgeOutHistory = z.array(z.object({
  digest,
  at: z.iso.datetime(),
  from: mayanBridgeOutQuoteRequest.shape.from,
  to: mayanBridgeOutQuoteRequest.shape.to,
  amountIn64: amountAtoms,
  recipient: evmAddress,
  state: z.enum(["submitted", "unconfirmed", "executed", "failed_execution"]),
}));
