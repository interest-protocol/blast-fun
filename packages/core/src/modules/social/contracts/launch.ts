import { SUI_OBJECT_ID_PATTERN } from "../../../lib/sui/ids.ts";
import { z } from "zod";
import { validLaunchAmount } from "./launch-amount.ts";
import { createDraftResponseSchema } from "./create.ts";
import { MIGRATOR_VENUES } from "../../launchpad-contract/venues.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

/**
 * Launch (`/launch`, a bonding-curve coin): the signed-in account's launch
 * drafts, kept on the server so they autosave, resume on another device and
 * make publishing idempotent, and the publish plan that turns a finished
 * draft into its three transactions. Every route is the account's own data:
 * `auth: "account"`, an account required, `Cache-Control: private, no-store`.
 *
 * - `GET /api/social/me/launches`: the account's unpublished drafts, most
 *   recently saved first (at most `LAUNCH_DRAFT_LIMIT`).
 * - `GET /api/social/me/launches/{id}`: one draft (`LaunchDraftResponse`).
 * - `PUT /api/social/me/launches/{id}` `{ version, draft }`: creates at
 *   `version: 0` or replaces at the stored version; another version is
 *   `409 draft_conflict` with the stored draft in `error.draft`.
 *   Optional `show_images` on an existing draft detaches or restores its
 *   own logo and cover in that same save, using the original `creation_stamp`.
 * - `PUT /api/social/me/launches/{id}` `{ abandon: true, creation_stamp?,
 *   version? }` (`launchDraftAbandonRequestSchema`): resets the draft, hiding
 *   it; answers `{ abandoned: true }`. With `version` (the draft version the
 *   client last saw) a draft saved since is kept and answered with
 *   `409 draft_conflict` and the saved draft in `error.draft`; without it
 *   the current version is abandoned, as older clients expect. A draft whose
 *   coin is on chain is `409 draft_published` either way.
 * - `DELETE /api/social/me/launches/{id}`: removes an unpublished draft (204).
 * - `PUT /api/social/me/launches/{id}/logo`: the coin's image (PNG, JPEG or
 *   WebP, at most 2 MiB), stored as a 512 px WebP; answers the draft.
 * - `POST /api/social/me/launches/{id}/cover` (multipart `cover`) and
 *   `DELETE`: the 3:1 cover the coin page shows; answers the draft.
 *   All three media writes accept `?version=` and refuse a stale revision
 *   with `409 draft_conflict` and the saved draft in `error.draft`. For older
 *   clients the server checks the version it read before working on the media.
 * - `POST /api/social/me/launches/{id}/publish` `{ version, step, creator,
 *   coin?, fee? }`: one transaction of the plan, built by the server from the
 *   stored draft (sponsored for a Blast wallet), or `409 publish_unavailable`.
 *   A creating wallet that cannot cover what the launch spends is refused with
 *   `409 insufficient_gas` for its SUI, and `409 insufficient_first_buy` for
 *   the coin the first buy is made in. Normally before the step is built, from
 *   one balance read per coin; where a balance cannot be read, or the wallet
 *   empties between the read and the build, the build's own refusal answers
 *   the same two codes. A step already saved for this version is answered
 *   from the draft before either check, so a retry never refuses bytes the
 *   creator can still submit.
 *   `create_launch` also takes optional `fee_quote_id` and
 *   `first_buy_quote_id` (sealed `POST /api/social/trades/quote` ids) from
 *   the account's Blast wallet: the step swaps the quoted coin into the
 *   creation fee's SUI and the first buy's quote coin inside the same
 *   transaction. With a SUI quote coin both amounts are SUI, so one quote
 *   pays both: `first_buy_quote_id` when there is a first buy (its minimum
 *   covers the fee and the first buy), else `fee_quote_id`. Every other step,
 *   and any other wallet, is `400 invalid_request`. The response is unchanged.
 * - `POST /api/social/me/launches/{id}/published` `{ launch_id }`: records
 *   the launch the draft became; once only.
 * - With `launch_recovery=1` a draft answers `recovery` and the list answers
 *   `recovered`: coins an earlier approval published, and launches it created,
 *   after the draft moved on, and a refunded publishing fee. A publish step whose launch
 *   already landed from earlier bytes is `409 draft_published` with
 *   `error.published_launch_id`, which the client records instead of signing.
 * - `GET /api/social/launch-context` (server render only): the rules and the
 *   quotes and venues offered now.
 * - With `launch_fee=1` the context and a draft answer `launch_fee`: what Blast
 *   charges for the launch, in MIST, set on the admin website and included in
 *   `rules.creation_fee`. The publish body's `launch_fee` agrees to it at
 *   `publish_coin`, and `create_launch` pays it, so a launch that is not
 *   created costs nothing. `409 price_changed` with the current `launch_fee`
 *   when the page showed another. The contract has no such fee: a request that
 *   names none pays none. A post-quantum coin pays its own price instead, and
 *   `409 price_changed` answers that one's current terms in `post_quantum`.
 */

/** Older web clients use a strict draft schema. They can only access drafts they can render. */
export const LAUNCH_RECIPIENT_CAPABILITY = "creator_fee_recipient";
export const LAUNCH_DRAFT_GENERATION_CAPABILITY = "draft_generation";
export const LAUNCH_DRAFT_RECOVERY_CAPABILITY = "draft_recovery";
/** Asks for `coin_published`; a client whose response schema predates the field must not receive it. */
export const LAUNCH_COIN_PUBLISHED_CAPABILITY = "coin_published";
export const LAUNCH_CATALOG_QUOTES_CAPABILITY = "catalog_quotes";
export const LAUNCH_PROGRESS_CAPABILITY = "launch_progress";
export const LAUNCH_POST_QUANTUM_CAPABILITY = "post_quantum";
/** Asks for `launch_fee`, and for `rules.creation_fee` to include it; an older strict client must not receive the field. */
export const LAUNCH_FEE_CAPABILITY = "launch_fee";
/** Asks for `recovery` on a draft and `recovered` on the list; older strict clients must not receive either. */
export const LAUNCH_RECOVERY_CAPABILITY = "launch_recovery";

export const SOCIAL_LAUNCH_DRAFTS_PATH = "/api/social/me/launches";
export const SOCIAL_LAUNCH_CONTEXT_PATH = "/api/social/launch-context";
export const SOCIAL_LAUNCH_DRAFTS_ROUTE = "GET /api/social/me/launches";
export const SOCIAL_LAUNCH_DRAFT_READ_ROUTE = "GET /api/social/me/launches/{id}";
export const SOCIAL_LAUNCH_DRAFT_SAVE_ROUTE = "PUT /api/social/me/launches/{id}";
export const SOCIAL_LAUNCH_DRAFT_DELETE_ROUTE = "DELETE /api/social/me/launches/{id}";
export const SOCIAL_LAUNCH_DRAFT_LOGO_ROUTE = "PUT /api/social/me/launches/{id}/logo";
export const SOCIAL_LAUNCH_DRAFT_COVER_ROUTE = "POST /api/social/me/launches/{id}/cover";
export const SOCIAL_LAUNCH_DRAFT_COVER_DELETE_ROUTE = "DELETE /api/social/me/launches/{id}/cover";
export const SOCIAL_LAUNCH_DRAFT_PUBLISH_ROUTE = "POST /api/social/me/launches/{id}/publish";
export const SOCIAL_LAUNCH_DRAFT_PUBLISHED_ROUTE = "POST /api/social/me/launches/{id}/published";

export const socialLaunchDraftPath = (id: string): string => `${SOCIAL_LAUNCH_DRAFTS_PATH}/${encodeURIComponent(id)}`;
export const socialLaunchDraftLogoPath = (id: string): string => `${socialLaunchDraftPath(id)}/logo`;
export const socialLaunchDraftCoverPath = (id: string): string => `${socialLaunchDraftPath(id)}/cover`;
export const socialLaunchDraftPublishPath = (id: string): string => `${socialLaunchDraftPath(id)}/publish`;
export const socialLaunchDraftPublishedPath = (id: string): string => `${socialLaunchDraftPath(id)}/published`;

/** A save body is at most 16 KiB (32 recipients with labels fit in about 6 KiB). */
export const LAUNCH_DRAFT_BODY_LIMIT_BYTES = 16 * 1_024;
/** A publish body is at most 12 KiB: two sealed trade quote ids of up to 3,000 characters each fit with room to spare. */
export const LAUNCH_PUBLISH_BODY_LIMIT_BYTES = 12 * 1_024;
/** The optional pay-any-coin fields of a `create_launch` publish body: sealed trade quote ids. */
export const LAUNCH_PUBLISH_QUOTE_FIELDS = ["fee_quote_id", "first_buy_quote_id"] as const;
export type LaunchPublishQuoteField = (typeof LAUNCH_PUBLISH_QUOTE_FIELDS)[number];
/** A quote id's shape; whether it opens, and for whom, is the server's to judge. */
export const launchPublishQuoteIdSchema = z.string().regex(/^q1\.[A-Za-z0-9_-]{16,2997}$/);
/** The editable draft quota and maximum recent draft results. */
export const LAUNCH_DRAFT_LIMIT = 10;
export type LaunchDraftResponse = Readonly<z.infer<typeof launchDraftResponseSchema>>;
export type LaunchDraftSummary = Readonly<z.infer<typeof launchDraftSummarySchema>>;
export type LaunchDraftList = Readonly<z.infer<typeof launchDraftListSchema>>;
export const launchShowImagesSchema = z.strictObject({ logo: z.boolean(), cover: z.boolean() });
export const launchCreationStampSchema = z.string().regex(/^\d{1,15}\.\d{6}$/);
export type LaunchShowImages = Readonly<z.infer<typeof launchShowImagesSchema>>;

export const LAUNCH_PUBLISH_STEPS = ["publish_coin", "register_currency", "create_launch"] as const;
export type LaunchPublishStepKind = (typeof LAUNCH_PUBLISH_STEPS)[number];

/** Wallet balance to keep available before publishing a coin; unused SUI stays in the wallet. */
export const INITIAL_LAUNCH_GAS_RESERVE_MIST = 2_000_000_000n;

export function launchGasReserve(step: LaunchPublishStepKind, budget: bigint): bigint {
  if (step === "publish_coin") return budget > INITIAL_LAUNCH_GAS_RESERVE_MIST ? budget : INITIAL_LAUNCH_GAS_RESERVE_MIST;
  return budget * BigInt(LAUNCH_PUBLISH_STEPS.length - LAUNCH_PUBLISH_STEPS.indexOf(step));
}

/** Optional on insufficient_gas so old clients and unpriced refusals still work. */
const mist = z.string().regex(/^(0|[1-9]\d{0,20})$/);
export const launchFeeSchema = mist;
export const launchFundingSchema = z.object({
  balance_mist: mist.nullable(),
  gas_mist: mist.nullable(),
  launch_mist: mist,
  kind: z.enum(["gas", "creation_fee"]),
});
export type LaunchFunding = z.infer<typeof launchFundingSchema>;

/** An owned object as a publish step's effects name it. */
export type LaunchOwnedObject = Readonly<{ object_id: string; version: string; digest: string }>;

/**
 * What the client read from earlier steps' effects: the coin type, the
 * `LaunchTicket` the publish transferred to the creator, and the `Currency`
 * (its `Receiving` reference before registration, its shared version after).
 */
export type LaunchPublishCoin = Readonly<{
  coin_type: string;
  ticket?: LaunchOwnedObject;
  sealed_treasury_cap?: LaunchOwnedObject;
  currency: LaunchOwnedObject | Readonly<{ object_id: string; initial_shared_version: string }>;
}>;

export type LaunchPublishStep = Readonly<z.infer<typeof launchPublishStepSchema>>;
export type LaunchPublishPlan = Readonly<z.infer<typeof launchPublishPlanSchema>>;

/** Why a publish plan is unavailable now. */
export const LAUNCH_PUBLISH_BLOCKERS = ["launchpad_not_deployed", "launch_config", "quote_not_admitted", "venue_not_admitted", "template_unavailable"] as const;
export type LaunchPublishBlocker = (typeof LAUNCH_PUBLISH_BLOCKERS)[number];

/** What the page needs before any draft loads: the rules, or why launching is off. */
export type LaunchPageContext = Readonly<{
  rules: LaunchRules | null;
  creator_x_available?: boolean;
  post_quantum?: LaunchPostQuantumTerms;
  /** MIST, already in `rules.creation_fee`; a post-quantum launch does not pay it. */
  launch_fee?: string;
  publish: Readonly<{ available: boolean; reasons: readonly LaunchPublishBlocker[] }>;
}>;

const launchBpsSchema = z.number().int().min(0).max(10_000);
const launchRecipientSchema = z.strictObject({
  label: z.string().max(40), address: z.string().max(66), bps: launchBpsSchema,
});

/** Stored drafts have already been normalized; incomplete form values remain valid. */
export const launchDraftSchema = z.strictObject({
  name: z.string().max(128), symbol: z.string().max(32).regex(/^[A-Z0-9_]*$/),
  description: z.string().max(1_024), decimals: z.number().int().min(0).max(18),
  burnable: z.boolean(), sell_burn_bps: z.number().int().min(0).max(5_000),
  quote_type: z.string().max(512), virtual_quote: z.number(),
  graduation_target: z.number(), curve_bps: launchBpsSchema, pool_bps: launchBpsSchema,
  recipients: z.array(launchRecipientSchema).max(16).readonly(),
  venue: z.enum(MIGRATOR_VENUES), pool_fee: z.number().int().min(1).max(1_000_000),
  creator_fee_bps: launchBpsSchema, creator_x_handle: z.string().max(64).optional(),
  creator_fee_recipient: z.string().max(256).optional(), holders_fee_bps: launchBpsSchema,
  auto_lp_fee_bps: launchBpsSchema, burn_fee_bps: launchBpsSchema,
  fee_recipients: z.array(launchRecipientSchema).max(16).readonly(), first_buy: z.number(),
  tagline: z.string().max(160), site: z.string().max(2_048),
  x_handle: z.string().max(64), telegram: z.string().max(64),
  docs_url: z.string().max(2_048), audit_url: z.string().max(2_048),
}).refine((draft) => [draft.virtual_quote, draft.graduation_target, draft.first_buy]
  .every((amount) => validLaunchAmount(amount, draft.quote_type)));

export const launchRulesSchema = z.strictObject({
  meme_decimals: z.array(z.number().int().min(0).max(255)).readonly(),
  quote_fee_bps: launchBpsSchema, meme_fee_bps: launchBpsSchema,
  protocol_meme_bps: launchBpsSchema, protocol_quote_bps: launchBpsSchema,
  creation_fee: z.string().regex(/^(0|[1-9][0-9]*)$/), protocol_fee_share_bps: launchBpsSchema,
  pool_fee_meme_bps: launchBpsSchema, pool_fee_quote_bps: launchBpsSchema,
  quotes: z.array(z.string()).readonly(),
  cetus_tiers: createDraftResponseSchema.shape.cetus_tiers.unwrap(),
  bluefin_options: createDraftResponseSchema.shape.bluefin_options.unwrap(),
});

export const launchDraftSummarySchema = z.strictObject({
  draft_id: z.string().uuid(), version: z.number().int().positive(),
  updated_at_ms: z.number().int().nonnegative(), name: z.string(), symbol: z.string(),
  logo_url: z.string().nullable(),
});

/**
 * Why a publish transaction stopped being the draft's own (`social_launch_superseded_plans.reason`):
 * the values known today. `reason` accepts any short string, so a later reason never breaks a read.
 */
export const LAUNCH_SUPERSEDED_REASONS = ["failed", "route_expired", "unrouted", "first_buy_changed", "reopened", "abandoned", "refunded", "payment_renewed"] as const;
export const LAUNCH_RECOVERED_LIMIT = 5;
export const LAUNCH_UNRESOLVED_LIMIT = 16;
const launchDigestSchema = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const launchRecoveredKindSchema = z.enum(["coin", "launch"]);
/** A coin or launch an earlier approval of this draft published, read from its effects. */
export const launchRecoveredSchema = z.object({
  kind: launchRecoveredKindSchema,
  digest: launchDigestSchema,
  coin_type: z.string().min(1).max(512),
  launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable(),
  /** In the draft's quote coin: what the landed launch bought, and what the draft asked for when it landed. */
  first_buy: z.object({ executed: z.number().nonnegative(), requested: z.number().nonnegative() }).optional(),
  reason: z.string().min(1).max(32),
  recovered_at_ms: z.number().int().nonnegative(),
});
/** A refunded post-quantum publishing fee; the draft is editable again. `recipient` is the wallet that paid. */
export const launchRefundSchema = z.object({
  fee_mist: z.string().regex(/^[1-9][0-9]{0,18}$/),
  recipient: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
  payment_digest: launchDigestSchema,
  refund_digest: launchDigestSchema,
  refunded_at_ms: z.number().int().nonnegative(),
});
/**
 * Each entry point reads as absent when it does not parse, so a recovery the client cannot read
 * never stops the draft or the list from loading. That fallback would also hide a refund over one
 * field the server added later, so these objects leave an unknown field out instead of refusing it.
 */
export const launchRecoverySchema = z.object({
  recovered: launchRecoveredSchema.optional().catch(undefined),
  refund: launchRefundSchema.optional().catch(undefined),
  /** Earlier approvals that may still land. */
  unresolved: z.number().int().min(0).max(LAUNCH_UNRESOLVED_LIMIT),
});
/** A recent recovery on any of the account's drafts. `adopted: false` landed but was not attached: support settles it. */
export const launchRecoveredDraftSchema = z.object({
  draft_id: z.string().uuid(),
  symbol: z.string().max(32),
  kind: launchRecoveredKindSchema,
  coin_type: z.string().min(1).max(512),
  launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable(),
  digest: launchDigestSchema,
  adopted: z.boolean(),
  at_ms: z.number().int().nonnegative(),
});
export type LaunchRecovered = Readonly<z.infer<typeof launchRecoveredSchema>>;
export type LaunchRefund = Readonly<z.infer<typeof launchRefundSchema>>;
export type LaunchRecoveredDraft = Readonly<z.infer<typeof launchRecoveredDraftSchema>>;

export const launchDraftListSchema = z.strictObject({
  drafts: z.array(launchDraftSummarySchema).max(LAUNCH_DRAFT_LIMIT).readonly(),
  recovered: z.array(launchRecoveredDraftSchema).max(LAUNCH_RECOVERED_LIMIT).readonly().optional().catch(undefined),
});
export const launchDraftAbandonRequestSchema = z.strictObject({
  abandon: z.literal(true),
  creation_stamp: launchCreationStampSchema.optional(),
  /** The draft version the client last saw; absent from older clients. */
  version: z.number().int().positive().max(2_147_483_647).optional(),
});
export type LaunchDraftAbandonRequest = Readonly<z.infer<typeof launchDraftAbandonRequestSchema>>;
export const launchDraftAbandonedSchema = z.strictObject({ abandoned: z.literal(true) });
export const launchPostQuantumTermsSchema = z.strictObject({
  worker: z.string().regex(SUI_OBJECT_ID_PATTERN),
  fee_mist: z.string().regex(/^[1-9][0-9]{0,18}$/),
});
export type LaunchPostQuantumTerms = Readonly<z.infer<typeof launchPostQuantumTermsSchema>>;

const launchOwnedObjectSchema = z.strictObject({
  object_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  version: z.string().regex(/^[1-9][0-9]*$/),
  digest: z.string().min(1).max(64),
});
export const launchPostQuantumDeliverySchema = z.strictObject({
  launchpad_original_package_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  coin: z.strictObject({
    coin_type: z.string().min(1).max(512),
    ticket: launchOwnedObjectSchema,
    sealed_treasury_cap: launchOwnedObjectSchema,
    currency: launchOwnedObjectSchema,
  }),
});
export type LaunchPostQuantumDelivery = Readonly<z.infer<typeof launchPostQuantumDeliverySchema>>;

// Only the owning account can request these references. A digest is not proof of payment.
const progressStep = z.strictObject({
  digest: z.string().min(1).max(64),
  package: z.string().regex(SUI_OBJECT_ID_PATTERN),
  corePackage: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
});

export const launchDraftResponseSchema = launchDraftSummarySchema.omit({ name: true, symbol: true }).extend({
  created_at_ms: z.number().int().nonnegative(), draft: launchDraftSchema,
  creation_stamp: launchCreationStampSchema.optional(),
  can_request_edit: z.literal(true).optional(),
  /** The coin already exists on chain: the draft can only finish its launch, never be reset or abandoned. */
  coin_published: z.literal(true).optional(),
  launch_progress: z.strictObject({
    creator: z.string().regex(SUI_OBJECT_ID_PATTERN),
    publish_coin: progressStep.optional(),
    create_launch: progressStep.optional(),
  }).optional(),
  post_quantum: launchPostQuantumTermsSchema.optional(),
  payment_state: z.enum(["legacy", "waiting", "paid", "refunding", "refunded"]).optional(),
  launch_fee: launchFeeSchema.optional(),
  recovery: launchRecoverySchema.optional().catch(undefined),
  publishing: z.boolean(), cover: createDraftResponseSchema.shape.cover,
  published_launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable(),
  issues: z.array(z.strictObject({
    section: z.enum(["coin", "curve", "split", "pool", "fees", "details", "buy"]),
    path: z.string(), message: z.string(),
  })).readonly(),
  rules: launchRulesSchema,
});

export const launchPublishStepSchema = z.strictObject({
  kind: z.enum(LAUNCH_PUBLISH_STEPS), transaction: z.string().min(1),
  sponsorship: z.strictObject({ reservation_id: z.string().uuid(), transaction_bytes: z.string().min(1) }).optional(),
});
export const launchPublishPlanSchema = z.strictObject({
  draft_id: z.string(), version: z.number().int().positive(),
  launchpad_original_package_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  core_original_package_id: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
  deployment_fingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  steps: z.tuple([launchPublishStepSchema]).readonly(),
});

/** Signing requires deployment provenance; byte decoding remains in the signing verifier. */
export const launchSigningPublishPlanSchema = z.object({
  ...launchPublishPlanSchema.shape,
  core_original_package_id: launchPublishPlanSchema.shape.core_original_package_id.unwrap(),
  deployment_fingerprint: launchPublishPlanSchema.shape.deployment_fingerprint.unwrap(),
  steps: z.array(z.object(launchPublishStepSchema.shape)).length(1),
});

/** First-party projection accepts additive fields just as the signing reader does. */
export const launchPublishResponseSchema = z.object({
  ...launchPublishPlanSchema.shape,
  steps: z.tuple([z.object(launchPublishStepSchema.shape)]).readonly(),
});
