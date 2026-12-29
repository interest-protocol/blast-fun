import { z } from "zod";

import {
  APP_PERP_SIDES, APP_PERP_STATES, APP_PERP_STEP_KINDS, APP_PERP_STOP_REASONS, APP_PERP_VENUES, appPerpShownSchema, appPerpsConfigSchema, type AppPerpSide, type AppPerpStepKind,
} from "./app-perps.ts";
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
export const APP_ORDER_TAKE_BACK_PATH = "/api/social/app/orders/:order_id/take-back";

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

export const appSideSchema = z.enum(["buy", "sell", "withdraw", ...APP_PERP_SIDES]);
export type AppSide = z.infer<typeof appSideSchema>;

export const APP_STEP_KINDS = ["move", "buy", "sell", "send", ...APP_PERP_STEP_KINDS] as const;
export type AppStepKind = (typeof APP_STEP_KINDS)[number];
export const isPerpSide = (side: AppSide): side is AppPerpSide => (APP_PERP_SIDES as readonly string[]).includes(side);
export const isPerpStep = (kind: AppStepKind): kind is AppPerpStepKind => (APP_PERP_STEP_KINDS as readonly string[]).includes(kind);

/** `moving`: a move left its chain and has not arrived, or a perps request waits for the venue. `returned`: the bridge sent the dollars back. */
export const APP_STEP_STATES = ["waiting", "approve", "sent", "checking", "moving", "done", "failed", "cancelled", "returned"] as const;
export type AppStepState = (typeof APP_STEP_STATES)[number];

export const APP_ORDER_STATES = [
  "approve", "bridging", "buying", "selling", "sending", "checking",
  "bought", "sold", "sent", "bridged_not_bought", "stopped_halfway", "not_bridged", "returned",
  "not_bought", "not_sold", "not_sent", "cancelled",
  ...APP_PERP_STATES,
] as const;
export type AppOrderState = (typeof APP_ORDER_STATES)[number];

/** Why a step stopped. */
export const APP_STOP_REASONS = [
  "price_changed", "not_approved", "failed_on_chain", "expired", "no_route", "stock_halted", "stock_region", "chain_off", "bridge_refund",
  "network_fee_unavailable", "balance_changed", "launchpad_off",
  ...APP_PERP_STOP_REASONS,
] as const;
export const appStopReasonSchema = z.enum(APP_STOP_REASONS);
export type AppStopReason = z.infer<typeof appStopReasonSchema>;

/** A price for up to a hundred cancelled orders names each of them. */
export const APP_QUOTE_ID_MAX = 16_000;
export const appOrderRequestSchema = z.strictObject({ order_id: socialRequestIdSchema, quote_id: z.string().min(1).max(APP_QUOTE_ID_MAX) });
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
  /** What another launchpad and the coin's creator take on a coin that has not graduated there. Null for every other coin. */
  launchpad: z.object({ bps: z.number().int().min(0), usd }).nullable(),
  creator: z.object({ bps: z.number().int().min(0), usd }).nullable(),
});
export const appOrderAssetSchema = z.object({
  asset_id: appAssetIdSchema, chain: appChainSchema, kind: z.enum(["meme", "coin", "stock"]), symbol: z.string(), decimals: z.number().int().min(0).max(36),
});
export const appAcceptedSchema = z.object({ min_atoms: atoms.nullable(), min_usd: usd.nullable(), slippage_bps: z.number().int().nullable(), fees: appFeesSchema });
export const appPerpOrderSchema = appPerpShownSchema.extend({
  venue: z.enum(APP_PERP_VENUES),
  /** What a taken back request brought to the perps account. */
  returned_usd: usd.nullable(),
});

const stepBase = { step: z.number().int(), attempt: z.number().int(), state: z.enum(APP_STEP_STATES), transaction_id: z.string().nullable() };
const appOrderStepSchema = z.discriminatedUnion("kind", [
  z.object({
    ...stepBase, kind: z.literal("move"), from_chain: appChainSchema, to_chain: appChainSchema, usd, arrived_usd: usd.nullable(),
    /** Still on its way after a minute. */
    slow: z.boolean(),
  }),
  z.object({
    ...stepBase, kind: z.enum(["buy", "sell", "send", ...APP_PERP_STEP_KINDS]), chain: appChainSchema,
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
  accepted: appAcceptedSchema.extend({ perp: appPerpOrderSchema.nullable() }),
  /** `accepted.perp`, with what really came where the venue has said so. Null for everything else. */
  perp: appPerpOrderSchema.nullable(),
  /** From when a request that nobody filled may be taken back. Null for every other order. */
  take_back_from_ms: z.number().int().positive().nullable(),
  can_take_back: z.boolean(),
  received: z.object({
    asset_id: z.string(), atoms: atoms.nullable(), decimals: z.number().int().nullable(), shown_amount: z.string().nullable(), usd: usd.nullable(),
  }).nullable(),
  fees_paid: z.object({ blast_usd: usd, moving_usd: usd, network_usd: usd, launchpad_usd: usd.nullable(), creator_usd: usd.nullable() }).nullable(),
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
      /** Null when no money leaves the wallet, or none comes. */
      pay: z.object({ asset_id: z.string(), atoms }).nullable(),
      receive: z.object({ asset_id: z.string(), min_atoms: atoms, to: z.string(), promised: z.boolean() }).nullable(),
    }),
  }).nullable(),
  /** While the order is `checking`: the latest time at which we know what became of it. Null otherwise, and when nobody can say. */
  checking_until_ms: z.number().int().positive().nullable(),
  next_read_ms: z.number().int().positive(),
  created_at_ms: z.number().int(),
  updated_at_ms: z.number().int(),
});
export type AppOrder = Readonly<z.infer<typeof appOrderSchema>>;

export const APP_CONFIG_PATH = "/api/social/app/config";
export const APP_WALLETS_PATH = "/api/social/app/wallets";
export const APP_BALANCE_PATH = "/api/social/app/balance";
export const APP_QUOTES_PATH = "/api/social/app/quotes";
export const APP_WITHDRAWALS_PATH = "/api/social/app/withdrawals";
export const APP_WITHDRAWAL_TERMS_PATH = "/api/social/app/withdrawals/terms";
export const APP_STOCK_TERMS_PATH = "/api/social/app/stock-terms";

const bps = z.number().int().min(0).max(1_000);
const chainSwitches = z.object({ buy: z.boolean(), sell: z.boolean(), withdraw: z.boolean() });
export const appConfigSchema = z.object({
  /** Where a new person's dollars live. */
  home_chain: appChainSchema,
  chains: z.object({ sui: chainSwitches, solana: chainSwitches, robinhood: chainSwitches }),
  moves: z.array(z.object({ from: appChainSchema, to: appChainSchema, via: appChainSchema.nullable(), on: z.boolean(), min_usd: usd })),
  /** Blast's fee on a buy. A sale pays none. */
  fees_bps: z.object({ meme: bps, coin: bps, stock: bps, sui_meme: bps }),
  stocks: z.object({ on: z.boolean(), terms_version: z.string().min(1).max(32) }),
  max_order_usd: usd,
  /** Null while this app has no perps. */
  perps: appPerpsConfigSchema.nullable(),
  min_app_version: z.string(),
});
export type AppConfig = Readonly<z.infer<typeof appConfigSchema>>;

export const appWalletsSchema = z.object({
  wallets: z.array(z.object({
    chain: appChainSchema,
    /** `unavailable`: we could not read it just now. Never offer to make one then. */
    status: z.enum(["ready", "missing", "unavailable"]),
    wallet_id: z.string().nullable(),
    address: z.string().nullable(),
    other_signers: z.boolean().nullable(),
  })),
  deposit_chain: appChainSchema,
});
export type AppWallets = Readonly<z.infer<typeof appWalletsSchema>>;

export const appBalanceSchema = z.object({
  as_of_ms: z.number().int(),
  available_usd: usd,
  on_the_way_usd: usd,
  /** False when a chain could not be read: the total is without it. */
  complete: z.boolean(),
  parts: z.array(z.object({
    chain: appChainSchema, token: z.enum(["USDC", "USDG"]), status: z.enum(["ok", "missing", "unavailable"]),
    atoms: atoms.nullable(), decimals: z.literal(6), usd: usd.nullable(),
  })),
  on_the_way: z.array(z.object({ order_id: z.string(), to_chain: appChainSchema, usd })),
  /** At the perps venues, never part of `available_usd`: free money, positions as if they closed now, and wins that still wait. Null when it can't be read now. */
  in_perps_usd: usd.nullable(),
  next_read_ms: z.number().int().positive(),
});
export type AppBalance = Readonly<z.infer<typeof appBalanceSchema>>;

const slippage = z.number().int().min(1).max(2_000).optional();
const atomsInput = z.string().regex(/^[1-9]\d{0,77}$/);
/** The number of the contract list inside the app: it signs only calls on that list. */
const contractsVersion = z.number().int().min(1).max(1_000_000);
export const appQuoteRequestSchema = z.union([
  z.strictObject({ side: z.literal("buy"), asset_id: appAssetIdSchema, spend_usd: z.string().max(16), slippage_bps: slippage, contracts_version: contractsVersion }),
  z.strictObject({ side: z.literal("sell"), asset_id: appAssetIdSchema, atoms: atomsInput, slippage_bps: slippage, contracts_version: contractsVersion }),
  z.strictObject({ side: z.literal("sell"), asset_id: appAssetIdSchema, all: z.literal(true), slippage_bps: slippage, contracts_version: contractsVersion }),
  /** Buy again with the dollars that arrived. */
  z.strictObject({ order_id: socialRequestIdSchema, slippage_bps: slippage, contracts_version: contractsVersion }),
]);
export type AppQuoteRequest = Readonly<z.infer<typeof appQuoteRequestSchema>>;

export const APP_QUOTE_REFUSALS = [
  "not_enough_dollars", "dollars_split", "balance_unknown", "too_small", "no_route", "move_unavailable", "chain_off", "asset_off",
  "stock_region", "stock_terms", "stock_halted", "stock_paused", "order_open", "network_fee_unavailable", "price_changed", "app_update_needed", "launchpad_off",
] as const;
export type AppQuoteRefusal = Readonly<{ code: (typeof APP_QUOTE_REFUSALS)[number] } & Record<string, unknown>>;

export const appQuoteSchema = z.object({
  quote_id: z.string().nullable(),
  expires_at_ms: z.number().int().nullable(),
  side: z.enum(["buy", "sell"]),
  asset: appOrderAssetSchema,
  spend_usd: usd.nullable(),
  slippage_bps: z.number().int(),
  /** What leaves in a sale, and its value before fees. */
  sell: z.object({ atoms, shown_amount: z.string(), value_usd: usd.nullable() }).nullable(),
  /** The coin for a buy, dollars for a sale. Null without a price. */
  receive: z.union([
    z.object({ atoms, min_atoms: atoms, shown_amount: z.string(), min_shown_amount: z.string() }),
    z.object({ chain: appChainSchema, usd, min_usd: usd }),
  ]).nullable(),
  fees: appFeesSchema.nullable(),
  moves: z.array(z.object({
    from_chain: appChainSchema, to_chain: appChainSchema, send_usd: usd, min_arrive_usd: usd,
    /** False when the bridge only estimates the least that arrives. */
    promised: z.boolean(),
    seconds: z.number().int(),
  })),
  price_impact_bps: z.number().int().nullable(),
  can_order: z.boolean(),
  refusal: z.looseObject({ code: z.enum(APP_QUOTE_REFUSALS) }).nullable(),
  next_read_ms: z.number().int().positive(),
});
export type AppQuote = Readonly<z.infer<typeof appQuoteSchema>>;

export const appWithdrawalRequestSchema = z.strictObject({
  order_id: socialRequestIdSchema, chain: appChainSchema, asset_id: appAssetIdSchema, atoms: atomsInput, recipient: z.string().min(1).max(128), contracts_version: contractsVersion,
});
export const appWithdrawalTermsSchema = z.object({ most_atoms: atoms, decimals: z.number().int(), fee_usd: usd });
export const appStockTermsRequestSchema = z.strictObject({ version: z.string().min(1).max(32), not_us_person: z.literal(true), country_allowed: z.literal(true) });
export const appOrdersPageSchema = z.object({ orders: z.array(appOrderSchema), next_cursor: z.string().nullable(), next_read_ms: z.number().int().positive() });
