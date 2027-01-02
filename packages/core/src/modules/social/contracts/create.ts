import { z } from "zod";
import { MIGRATOR_VENUES } from "@blast/core/modules/launchpad-contract/venues.ts";
import { socialSaleCoverSourceSchema } from "@blast/core/modules/social/contracts/sales.ts";
import { socialUuidSchema } from "./primitives.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { CREATE_TAGLINE_MAX } from "./create-terms.ts";

export * from "./create-terms.ts";

/**
 * Create (social-feed UI-20, the live canonical UI's "Create a presale"): a
 * signed-in account's presale drafts, kept on the server so they autosave
 * and survive a reload or another device, and the publish plan that turns a
 * finished draft into the presale's creation transactions. Every route is
 * the account's own data: `auth: "account"`, an account required,
 * `Cache-Control: private, no-store`.
 *
 * - `GET /api/social/me/drafts?cursor=&limit=`: the account's drafts, most
 *   recently saved first, keyset paged (`create-draft-page`).
 *   `resume=true` restores only drafts edited after the account's latest publication.
 * - `GET /api/social/me/drafts/{id}`: one draft (`create-draft-response`).
 * - `PUT /api/social/me/drafts/{id}` `{ version, draft }`
 *   (`create-draft-request`): creates the draft at `version: 0` or replaces
 *   it at its current `version` (optimistic concurrency). The client picks
 *   the id (a UUID), so a retried create is harmless; a retried replace whose
 *   body is already stored answers the stored draft. Another version is
 *   `409 draft_conflict` with the stored draft in `error.draft`.
 * - `DELETE /api/social/me/drafts/{id}`: removes it; repeating is harmless (204).
 * - `PUT /api/social/me/drafts/{id}/logo`: the coin's image as the body
 *   (PNG, JPEG, GIF or WebP, at most 2 MiB), re-encoded to a 512 px square WebP in
 *   the public launch-asset store; answers the draft.
 * - `POST /api/social/me/drafts/{id}/cover` (R3-25): the sale's cover as
 *   `multipart/form-data` with one `cover` file (PNG, JPEG or WebP, at most
 *   4 MB; SVG refused), re-encoded through R3-24's `SALE_COVER_IMAGE` to a
 *   1536 × 512 WebP under `draft-covers/{id}/`; the logo's auth and bucket,
 *   `invalid_cover` / `cover_upload_unavailable`; answers the draft.
 *   `DELETE` removes it and answers the draft. Both are `409 draft_published`
 *   once the draft's sale is published (the sale's cover is then the sale's).
 * - `POST /api/social/me/drafts/{id}/published` (R3-25) `{ presale_id }`:
 *   records that the draft became that sale (the account must hold its
 *   `PresaleCap`, `403 not_sale_creator`) and, in the same transaction, writes
 *   the draft's tagline, links and cover into the sale's details (R3-24).
 *   Once only: a repeat with the same sale answers the details as they are;
 *   another sale is `409 draft_published`.
 * - `PUT /api/social/me/coin-logo`: a picture for a coin that is already
 *   live, under the draft logo's limits (at most 2 MiB; `invalid_logo`,
 *   `logo_upload_unavailable`), stored as a 512 px WebP. Answers its URL and
 *   changes no coin: only the coin's creator can put that URL on chain.
 * - `POST /api/social/me/drafts/{id}/publish`: the publish plan, or
 *   `409 publish_unavailable` with the reasons publishing is off.
 *   `publish_coin` and `create_presale` for a draft whose presale was created
 *   but never recorded are `409 draft_published` with its `presale_id` (null
 *   until it is indexed), so a second browser records that one instead of
 *   paying for another.
 *   `presale_fee` is the fee in MIST the creator agreed to, sent with every
 *   step: the presale's own transaction then pays it, so a sale that is not
 *   created costs nothing. The admin website sets it: `409 price_changed` with
 *   the current `presale_fee` when the page showed another, except for a coin
 *   published at that fee. `409 insufficient_balance` when the wallet holds
 *   less, before the coin is published. Only Blast's page asks for it: the
 *   contract has no such fee, and a request without it pays none.
 *
 * Every figure in a draft is a JSON number with a bound that keeps the
 * on-chain conversion exact: dollars have at most two decimals and are at
 * most `CREATE_MAX_USD`; the supply is whole tokens of a 9-decimal coin; BPS
 * are integers from 0 to 10,000; the pool fee is in millionths.
 */

// ---- the contract's bounds (blast_presale.move, bluefin.move, fee_policy.move) ----

export type CreateBuyerVesting = Pick<CreateRecipient, "vest" | "cliff" | "duration" | "cliff_unit" | "duration_unit">;

export type CreateRecipient = Readonly<Required<z.infer<typeof createRecipientSchema>>>;

export type CreateFeeRecipient = z.infer<typeof createDraftSchema>["fee_recipients"][number];

/** What the creator edits. The logo and the allowlist summary are the server's (see `CreateDraftResponse`). */
/** The normalized model supplies defaults for optional wire fields and recipient units. */
export type CreateDraft = Readonly<Omit<Required<z.infer<typeof createDraftSchema>>, "token_recipients" | "raise_recipients" | "quote_type" | "decimals"> & {
  token_recipients: readonly CreateRecipient[];
  raise_recipients: readonly CreateRecipient[];
  quote_type: string;
  decimals: number;
}>;

export type CreateDraftResponse = Readonly<Omit<z.infer<typeof createDraftResponseSchema>, "draft" | "quotes"> & {
  draft: CreateDraft;
  quotes: readonly string[];
}>;

export type CreateDraftRequest = Readonly<{ version: number; draft: CreateDraft }>;

export type CreateDraftListItem = z.infer<typeof createDraftPageSchema>["items"][number];

export type CreateDraftPage = Readonly<z.infer<typeof createDraftPageSchema>>;

const publishPackageIdSchema = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
export const publishPackageSchema = z.strictObject({
  package_id: publishPackageIdSchema,
  original_package_id: publishPackageIdSchema,
  core_original_package_id: publishPackageIdSchema,
  deployment_fingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  venue: z.enum(MIGRATOR_VENUES),
});

const publishStepSchema = z.strictObject({
  kind: z.enum(["publish_coin", "register_currency", "create_presale"]),
  sponsorship: z.strictObject({
    reservation_id: socialUuidSchema,
    transaction_bytes: z.string().min(1),
  }).optional(),
  transaction: z.xor([z.null(), z.string().min(2)]),
  presale_package: publishPackageSchema.optional(),
});

export const createPublishPlanSchema = z.strictObject({
  draft_id: socialUuidSchema,
  version: z.number().min(1).refine(Number.isInteger).meta({ type: "integer" }),
  steps: z.array(publishStepSchema).min(1).max(3),
}).meta({
  title: "One step of a draft's publish plan",
  description: "POST /api/social/me/drafts/{id}/publish 200: the step's transaction as Transaction.toJSON(), sender set to the publishing wallet. Embedded wallets also receive a sponsorship reservation and full transaction bytes. 409 publish_unavailable carries error.reasons instead. Each step identifies the presale package so wallet execution errors can be decoded safely. A policy refusal carries error.contract_error (EQuoteNotAllowed or EMigrationWitnessNotAllowed); an unreadable policy has no contract_error. Sponsored simulation refusals carry error.move_abort.",
});

// A signing call consumes one actionable transaction and can resume older
// checkpoints that did not carry the core package ID or venue.
export const savedPublishPackageSchema = publishPackageSchema.partial({
  core_original_package_id: true,
  venue: true,
});
const signingPublishStepSchema = z.object({
  ...publishStepSchema.shape,
  transaction: z.string().min(1),
  presale_package: savedPublishPackageSchema.optional(),
  sponsorship: publishStepSchema.shape.sponsorship.unwrap().extend({
    reservation_id: z.string().uuid(),
  }).optional(),
});
export const createSigningPublishPlanSchema = z.object({
  draft_id: z.string(),
  version: z.number().int().positive(),
  steps: z.array(signingPublishStepSchema).length(1),
});

export type CreateSigningPublishPlan = z.infer<typeof createSigningPublishPlanSchema>;

export type CreatePublishStep = Readonly<z.infer<typeof publishStepSchema>>;
export type CreatePublishPlan = Readonly<{
  draft_id: z.infer<typeof createPublishPlanSchema>["draft_id"];
  version: z.infer<typeof createPublishPlanSchema>["version"];
  steps: readonly CreatePublishStep[];
}>;

// Published wire contracts. Semantic request checks keep their ordered route refusals.
export const createRecipientSchema = z.strictObject({
  label: z.string().refine((value) => [...value].length <= 20).meta({"maxLength": 20}),
  address: z.string().refine((value) => [...value].length <= 66).meta({"maxLength": 66}),
  bps: z.number().min(0).max(1000000).refine(Number.isInteger).meta({"type": "integer"}),
  vest: z.boolean(),
  cliff: z.number().min(0).max(9007199254740991).refine(Number.isInteger).meta({"type": "integer"}),
  duration: z.number().min(0).max(9007199254740991).refine(Number.isInteger).meta({"type": "integer"}),
  cliff_unit: z.enum(["months", "weeks", "days", "hours", "minutes", "seconds", "milliseconds"]).meta({ default: "months" }).optional(),
  duration_unit: z.enum(["months", "weeks", "days", "hours", "minutes", "seconds", "milliseconds"]).meta({ default: "months" }).optional(),
});

export const createDraftSchema = z.strictObject({
  name: z.string().refine((value) => [...value].length <= 32).meta({"maxLength": 32}),
  symbol: z.string().regex(new RegExp("^[A-Z0-9]{0,10}$", "u")),
  tagline: z.string().refine((value) => [...value].length <= CREATE_TAGLINE_MAX).meta({"maxLength": CREATE_TAGLINE_MAX}),
  supply: z.number().min(0).max(9007199254740991).refine(Number.isInteger).meta({"type": "integer"}),
  decimals: z.literal([6, 9]).meta({"type": "integer", "description": "Token precision: 6 or 9, defaulting to 9 for older drafts."}).optional(),
  burnable: z.boolean(),
  target: z.number().min(0).max(10000000000000),
  days: z.literal([1, 3, 7, 14]),
  eligibility: z.enum(["open", "allowlist"]),
  wallet_cap: z.number().min(0).max(10000000000000),
  min_commitment: z.number().min(0).max(10000000000000),
  max_wallets: z.number().min(0).max(655360).refine(Number.isInteger).meta({"type": "integer"}),
  allowlist_id: z.string().regex(new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u")).nullable(),
  lift: z.boolean(),
  lift_hours: z.literal([1, 6, 24]),
  lift_access: z.enum(["eligible", "anyone"]),
  lift_max_wallets: z.number().min(0).max(655360).refine(Number.isInteger).meta({"type": "integer"}),
  lift_min: z.number().min(0).max(10000000000000),
  lift_hard_cap: z.boolean(),
  buyers_bps: z.number().min(0).max(1000000).refine(Number.isInteger).meta({"type": "integer"}),
  pool_bps: z.number().min(0).max(1000000).refine(Number.isInteger).meta({"type": "integer"}),
  token_recipients: z.array(createRecipientSchema).max(64).readonly(),
  raise_recipients: z.array(createRecipientSchema).max(64).readonly(),
  venue: z.enum(["cetus", "bluefin"]),
  pool_fee: z.number().min(1).max(1000000).refine(Number.isInteger).meta({"type": "integer"}),
  lp_days: z.literal([7, 14, 30]),
  start_ms: z.number().min(1).max(8640000000000000).refine(Number.isInteger).meta({"type": "integer"}).nullable().meta({"description": "When commitments open (epoch ms), or null to open them as the sale is published. Older drafts omit it (null)."}).optional(),
  launch_when_filled: z.boolean().meta({"description": "Close at the target with a hard cap from the start, independently of lifting wallet limits. Older drafts default to the scheduled end."}).optional(),
  holders_bps: z.number().min(0).max(1000000).refine(Number.isInteger).meta({"type": "integer"}),
  fee_recipients: z.array(z.strictObject({
    self: z.boolean(),
    label: z.string().refine((value) => [...value].length <= 20).meta({"maxLength": 20}),
    address: z.string().refine((value) => [...value].length <= 66).meta({"maxLength": 66}),
    bps: z.number().min(0).max(1000000).refine(Number.isInteger).meta({"type": "integer"}),
  })).min(1).max(16).readonly(),
  quote_type: z.string().max(512).regex(COIN_TYPE).meta({ description: "The coin the sale raises, one with a raise number in the coin list. Amounts are in this coin. Defaults to USDC." }).optional(),
  site: z.string().refine((value) => [...value].length <= 512).meta({"description": "R3-25: the links as typed (each optional, blank when unset); a wrong one is an issue in the links section. Optional on a save; always in an answer.", "maxLength": 512}).optional(),
  x_handle: z.string().refine((value) => [...value].length <= 512).meta({"description": "A pasted profile link or an @ is accepted and kept as the bare handle (at most 64 characters).", "maxLength": 512}).optional(),
  telegram: z.string().refine((value) => [...value].length <= 512).meta({"maxLength": 512}).optional(),
  docs_url: z.string().refine((value) => [...value].length <= 512).meta({"maxLength": 512}).optional(),
  audit_url: z.string().refine((value) => [...value].length <= 512).meta({"maxLength": 512}).optional(),
  buyer_vesting: z.strictObject({
    vest: z.boolean(),
    cliff: z.number().min(0).max(9007199254740991).refine(Number.isInteger).meta({"type": "integer"}),
    duration: z.number().min(0).max(9007199254740991).refine(Number.isInteger).meta({"type": "integer"}),
    cliff_unit: z.enum(["months", "weeks", "days", "hours", "minutes", "seconds", "milliseconds"]).meta({ default: "months" }),
    duration_unit: z.enum(["months", "weeks", "days", "hours", "minutes", "seconds", "milliseconds"]).meta({ default: "months" }),
  }).optional(),
}).meta({"title": "A presale draft", "description": "What the creator edits on the Create page (contracts/create.ts CreateDraft). Dollars have at most two decimals; BPS may exceed 10,000 while the form is being filled (the totals then say so); the creator's own fee row is the first and only one with self: true."});

export const createDraftRequestSchema = z.strictObject({
  version: z.number().min(0).max(2147483647).refine(Number.isInteger).meta({"type": "integer"}),
  draft: createDraftSchema,
}).meta({"title": "Save a presale draft", "description": "PUT /api/social/me/drafts/{id}: version 0 creates, the stored version replaces."});

export const coinLogoResponseSchema = z.strictObject({
  logo_url: z.string().regex(new RegExp("^https://\\S{1,2040}$", "u")),
}).meta({"title": "A stored coin logo", "description": "PUT /api/social/me/coin-logo 200 (private, no-store): the re-encoded logo's public address."});

export const createDraftResponseSchema = z.strictObject({
  draft_id: z.string().regex(new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u")),
  version: z.number().min(1).refine(Number.isInteger).meta({"type": "integer"}),
  created_at_ms: z.number().min(0).refine(Number.isInteger).meta({"type": "integer"}),
  updated_at_ms: z.number().min(0).refine(Number.isInteger).meta({"type": "integer"}),
  draft: createDraftSchema,
  logo_url: z.string().regex(new RegExp("^https://\\S{1,2040}$", "u")).nullable(),
  cover: z.strictObject({
    url: z.string().regex(new RegExp("^https://\\S{1,2040}$", "u")),
    width: z.number().min(1).refine(Number.isInteger).meta({"type": "integer"}),
    height: z.number().min(1).refine(Number.isInteger).meta({"type": "integer"}),
    source: socialSaleCoverSourceSchema.optional(),
  }).nullable().meta({"description": "R3-25: the sale's cover, re-encoded to 1536 x 512 (POST …/cover), or null."}),
  published_presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable().meta({"description": "R3-25: the sale this draft was published as (POST …/published), or null."}),
  allowlist: z.strictObject({
    allowlist_id: z.string().regex(new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u")),
    root: z.string().regex(new RegExp("^[0-9a-f]{64}$", "u")),
    leaf_count: z.number().min(1).max(65536).refine(Number.isInteger).meta({"type": "integer"}),
    min_cap: z.number().min(0),
    max_cap: z.number().min(0),
    quote_type: z.string().meta({"description": "R3-42: the coin the list's caps are in (min_cap and max_cap are whole coins of it)."}),
  }).nullable(),
  issues: z.array(z.strictObject({
    section: z.enum(["token", "links", "raise", "join", "split", "rsplit", "launch", "fees"]),
    path: z.string().regex(new RegExp("^[a-z_]+(\\.[0-9]+\\.[a-z_]+)?$", "u")),
    message: z.string().refine((value) => [...value].length >= 1).refine((value) => [...value].length <= 200).meta({"minLength": 1, "maxLength": 200}),
  })).max(400).readonly(),
  fee_policy: z.strictObject({
    raise_bps: z.number().min(0).max(9999).refine(Number.isInteger).meta({"type": "integer"}),
    token_bps: z.number().min(0).max(9998).refine(Number.isInteger).meta({"type": "integer"}),
    lp_fee_meme_bps: z.number().min(0).max(10000).refine(Number.isInteger).meta({"type": "integer"}),
    lp_fee_quote_bps: z.number().min(0).max(10000).refine(Number.isInteger).meta({"type": "integer"}),
    source: z.enum(["chain", "config"]),
  }),
  // Loose on purpose: a tab older than the backend must read a list naming coins it has never heard of.
  quotes: z.array(z.string().max(512)).min(0).refine((items) => new Set(items).size === items.length).readonly().meta({"description": "Known quote types admitted by the deployed CreationPolicy. SUI also requires a conversion price; TEST_SUI requires the development opt-in. Empty when the live policy cannot be read or no quote is available.", "uniqueItems": true}),
  cetus_tiers: z.record(z.string(), z.array(z.tuple([z.number().min(1).refine(Number.isInteger).meta({"type": "integer"}), z.number().min(1).refine(Number.isInteger).meta({"type": "integer"})]).readonly()).readonly()).nullable().meta({"description": "Live permissioned Cetus tiers keyed by quote type, or null when verification failed."}).optional(),
  bluefin_options: z.xor([
    z.strictObject({
      status: z.literal("unavailable"),
    }),
    z.strictObject({
      status: z.literal("ready"),
      min_tick: z.number().refine(Number.isInteger).meta({"type": "integer"}),
      max_tick: z.number().refine(Number.isInteger).meta({"type": "integer"}),
    })
  ]).optional(),
  sui_price: z.strictObject({
    usd_price: z.string().regex(new RegExp("^(0|[1-9][0-9]*)(\\.[0-9]+)?$", "u")),
    as_of_ms: z.number().min(0).refine(Number.isInteger).meta({"type": "integer"}),
  }).nullable().meta({"description": "R3-42: SUI's chain_read_v1.prices row the picker converts at; null without one."}),
}).meta({"title": "A presale draft as saved", "description": "GET or PUT /api/social/me/drafts/{id} (and the logo upload): the draft, its server-owned logo and allowlist summary, what is left to fix, and Blast's rates the issues were checked with. Cache-Control: private, no-store."});

export const createDraftPageSchema = z.strictObject({
  items: z.array(z.strictObject({
    draft_id: z.string().regex(new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", "u")),
    version: z.number().min(1).refine(Number.isInteger).meta({"type": "integer"}),
    name: z.string().refine((value) => [...value].length <= 32).meta({"maxLength": 32}),
    symbol: z.string().refine((value) => [...value].length <= 10).meta({"maxLength": 10}),
    target: z.number().min(0),
    logo_url: z.string().regex(new RegExp("^https://\\S{1,2040}$", "u")).nullable(),
    updated_at_ms: z.number().min(0).refine(Number.isInteger).meta({"type": "integer"}),
  })).max(50).readonly(),
  next_cursor: z.string().regex(new RegExp("^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{12}$", "u")).refine((value) => [...value].length <= 256).meta({"maxLength": 256}).nullable(),
}).meta({"title": "A page of the caller's presale drafts", "description": "GET /api/social/me/drafts: most recently saved first (keyset), and the next page's cursor. With resume=true, only drafts edited after the account's latest publication are returned."});
