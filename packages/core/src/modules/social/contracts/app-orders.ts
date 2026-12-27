import { z } from "zod";

import { socialRequestIdSchema } from "./primitives.ts";

/**
 * One order: from the person's tap to the coin, the dollars or a clear stop, on any chain. The phone makes the id and
 * signs. The server builds, records and sends (docs/social/iphone-app-server.md, "Orders").
 */
export const APP_ORDERS_PATH = "/api/social/app/orders";
export const APP_ORDER_PATH = "/api/social/app/orders/:order_id";
export const APP_ORDER_APPROVE_PATH = "/api/social/app/orders/:order_id/approve";
export const APP_ORDER_CANCEL_PATH = "/api/social/app/orders/:order_id/cancel";
export const APP_ORDER_RETRY_PATH = "/api/social/app/orders/:order_id/retry";

export const APP_CHAINS = ["sui", "solana", "robinhood"] as const;
export const appChainSchema = z.enum(APP_CHAINS);
export type AppChain = z.infer<typeof appChainSchema>;

/** `chain:address`, compared as whole text. Robinhood Chain addresses are lowercase. */
export const appAssetIdSchema = z.string().max(520).regex(
  /^(?:sui:0x[0-9a-f]{64}::[A-Za-z_][\w]*::[A-Za-z_][^\s]*|solana:[1-9A-HJ-NP-Za-km-z]{32,44}|robinhood:0x[0-9a-f]{40})$/,
);
export function chainOfAsset(assetId: string): AppChain {
  return appChainSchema.parse(assetId.slice(0, assetId.indexOf(":")));
}

export const appSideSchema = z.enum(["buy", "sell", "withdraw"]);
export type AppSide = z.infer<typeof appSideSchema>;

export const APP_STEP_KINDS = ["move", "buy", "sell", "send"] as const;
export type AppStepKind = (typeof APP_STEP_KINDS)[number];

/** `moving`: a move left its chain and has not arrived. `returned`: the bridge sent the dollars back. */
export const APP_STEP_STATES = ["waiting", "approve", "sent", "checking", "moving", "done", "failed", "cancelled", "returned"] as const;
export type AppStepState = (typeof APP_STEP_STATES)[number];

export const APP_ORDER_STATES = [
  "approve", "bridging", "buying", "selling", "sending", "checking",
  "bought", "sold", "sent", "bridged_not_bought", "stopped_halfway", "not_bridged", "returned",
  "not_bought", "not_sold", "not_sent", "cancelled",
] as const;
export type AppOrderState = (typeof APP_ORDER_STATES)[number];

/** Why a step stopped. */
export const APP_STOP_REASONS = [
  "price_changed", "not_approved", "failed_on_chain", "expired", "no_route", "stock_halted", "stock_region", "chain_off", "bridge_refund",
  "network_fee_unavailable",
] as const;
export const appStopReasonSchema = z.enum(APP_STOP_REASONS);
export type AppStopReason = z.infer<typeof appStopReasonSchema>;

export const appOrderRequestSchema = z.strictObject({ order_id: socialRequestIdSchema, quote_id: z.string().min(1).max(6_000) });
export const appOrderRetryRequestSchema = z.strictObject({ quote_id: z.string().min(1).max(6_000), attempt: z.number().int().min(2).max(100) });

export const appApprovalSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("sui_transaction"),
    /** Base64 P-256 signature from Privy's `generateAuthorizationSignature`. */
    authorization_signature: z.base64().min(1).max(512),
    expires_at_ms: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal("evm_batch"),
    authorization_signature: z.base64().min(1).max(512),
    /** A wallet's first batch only: the same kind of proof for the payload's `setup`. */
    setup_authorization_signature: z.base64().min(1).max(512).optional(),
    expires_at_ms: z.number().int().positive(),
  }),
  z.strictObject({ type: z.literal("solana_transaction"), signed_transaction: z.base64().min(1).max(4_096) }),
]);
export type AppApproval = Readonly<z.infer<typeof appApprovalSchema>>;
export const appApproveRequestSchema = z.strictObject({
  step: z.number().int().min(1).max(8),
  attempt: z.number().int().min(1).max(100),
  approval: appApprovalSchema,
});

const usd = z.string().regex(/^\d+\.\d{2}$/);
const atoms = z.string().regex(/^\d+$/);

export const appFeesSchema = z.object({
  blast: z.object({ bps: z.number().int().min(0), usd }),
  moving: z.object({ usd, max_usd: usd }),
  network: z.object({ usd, payer: z.literal("blast") }),
});
export const appOrderAssetSchema = z.object({
  asset_id: appAssetIdSchema, chain: appChainSchema, kind: z.enum(["meme", "coin", "stock"]), symbol: z.string(), decimals: z.number().int().min(0).max(36),
});
export const appAcceptedSchema = z.object({ min_atoms: atoms.nullable(), min_usd: usd.nullable(), slippage_bps: z.number().int().nullable(), fees: appFeesSchema });

const stepBase = { step: z.number().int(), attempt: z.number().int(), state: z.enum(APP_STEP_STATES), transaction_id: z.string().nullable() };
const appOrderStepSchema = z.discriminatedUnion("kind", [
  z.object({
    ...stepBase, kind: z.literal("move"), from_chain: appChainSchema, to_chain: appChainSchema, usd, arrived_usd: usd.nullable(),
    /** Still on its way after a minute. */
    slow: z.boolean(),
  }),
  z.object({
    ...stepBase, kind: z.enum(["buy", "sell", "send"]), chain: appChainSchema,
    /** A second try's own price. Null on the first. */
    accepted: appAcceptedSchema.nullable(),
  }),
]);
export type AppOrderStep = Readonly<z.infer<typeof appOrderStepSchema>>;

export const appOrderSchema = z.object({
  order_id: z.string(),
  side: appSideSchema,
  state: z.enum(APP_ORDER_STATES),
  final: z.boolean(),
  reason: appStopReasonSchema.nullable(),
  can_retry: z.boolean(),
  asset: appOrderAssetSchema,
  spend_usd: usd.nullable(),
  /** The price as the person tapped it. Never changes. */
  accepted: appAcceptedSchema,
  received: z.object({
    asset_id: z.string(), atoms: atoms.nullable(), decimals: z.number().int().nullable(), shown_amount: z.string().nullable(), usd: usd.nullable(),
  }).nullable(),
  fees_paid: z.object({ blast_usd: usd, moving_usd: usd, network_usd: usd }).nullable(),
  profit_usd: z.string().nullable(),
  market_cap_usd: usd.nullable(),
  /** Where a buy's dollars are. Null while they move, once they are spent, and while that is not known. */
  dollars_now: z.object({ chain: appChainSchema, usd }).nullable(),
  steps: z.array(appOrderStepSchema),
  /** The one transaction the phone signs now, with its chain's own fields beside these. */
  to_approve: z.looseObject({
    type: z.enum(["sui_transaction", "solana_transaction", "evm_batch"]), step: z.number().int(), attempt: z.number().int(), approve_by_ms: z.number().int(),
    wallet_id: z.string(),
    amounts: z.object({
      pay: z.object({ asset_id: z.string(), atoms }),
      receive: z.object({ asset_id: z.string(), min_atoms: atoms, to: z.string(), promised: z.boolean() }),
    }),
  }).nullable(),
  next_read_ms: z.number().int().positive(),
  created_at_ms: z.number().int(),
  updated_at_ms: z.number().int(),
});
export type AppOrder = Readonly<z.infer<typeof appOrderSchema>>;
