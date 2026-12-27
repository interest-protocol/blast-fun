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
    type: z.enum(["sui_transaction", "evm_transaction"]),
    /** Base64 P-256 signature from Privy's `generateAuthorizationSignature`. */
    authorization_signature: z.base64().min(1).max(512),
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
