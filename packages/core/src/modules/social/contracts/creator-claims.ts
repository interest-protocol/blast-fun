import { financialPlainCoinTypeSchema } from "./financial-wire.ts";
import { z } from "zod";

import { base64Schema, addressSchema } from "../../presale/contracts/primitives.ts";
import { socialSaleCoverSourceSchema } from "./sales.ts";
import { sponsorResponseSchema } from "../../presale/contracts/transaction-responses.ts";

/**
 * A launch's creator caps (`blast_fun::creator_authority`, contracts ADR 0080 and 0082).
 *
 * A launch names its creator recipient once, in the generated coin package: an `Address`, or an
 * `Account` — a 32-byte opaque commitment for a Blast account or a verified X assignment. The recipient claims
 * the launch's `CurveFeeCap` and `BlastMetadataCap` once with `launch::claim_creator_caps`. An
 * account claim carries an expiring Ed25519 attestation that this backend signs over
 * `CreatorClaimMessage { meme, account_commitment, claimant, expiry_ms }`; the contract verifies
 * it against `RuntimeConfig.creator_claim_signer_public_key`.
 *
 * `GET /api/social/me/creator-commitment`: signed in with an account, bucket `social_read`,
 * primary, `private, no-store`. The account's commitment, minted at random on first read and
 * never changed; a launch names it to make this account its creator recipient.
 *
 * `GET /api/social/me/creator-caps?launch_id=…`: private eligibility for the signed-in
 * caller. Performs the same identity and live signer checks as preparation. Success
 * returns the launch ID and eligible wallet. This read does not record a claim or
 * prepare a transaction.
 *
 * `POST /api/social/me/creator-caps` (`{ launch_id }`): signed in with an account, bucket
 * `social_claim`, `private, no-store`. The route reads the launch from the chain, checks its
 * recipient is still unclaimed and is this caller. It checks the verified X user ID,
 * the Blast account commitment, or the claimant's wallet, then signs an account claim for the Blast
 * wallet, builds the claim with the SDK (both caps to the Blast wallet; with `?fees=1`, in the same
 * transaction the creator fees the launch already holds, on its curve and in its vault), and dry-runs it. Fees
 * whose claim would abort, or that cannot be read, are left out, so they never block the caps. Every
 * caller's claim, a Privy embedded wallet's or a wallet session's, is sponsored in-process
 * (server-built `creator_caps` intent; the public sponsor route refuses it). Nothing is logged: the claim's `CreatorCapsClaimed` event, which
 * blast-infra indexes, is its record.
 *
 * Refusals besides the kit's: `400 invalid_request` (the body), `403 not_creator_recipient`,
 * `409 blast_wallet_missing`, `409 creator_caps_claimed` (already claimed or reassigned),
 * `409 claim_unavailable` (no released launchpad deployment, no configured signer, or a signer
 * the chain does not hold), `409 nothing_to_claim` (the claim's dry run aborts), `429`/`503`
 * from the sponsor, `503 service_unavailable` (the node or the database).
 */
export const CREATOR_COMMITMENT_ROUTE = "GET /api/social/me/creator-commitment";
export const CREATOR_CAPS_ELIGIBILITY_ROUTE = "GET /api/social/me/creator-caps";
export const CREATOR_CAPS_ROUTE = "POST /api/social/me/creator-caps";

export const CREATOR_COMMITMENT_PATH = "/api/social/me/creator-commitment";
export const CREATOR_CAPS_PATH = "/api/social/me/creator-caps";

export const creatorCommitmentSchema = z.looseObject({
  account_commitment: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CreatorCommitment = Readonly<z.infer<typeof creatorCommitmentSchema>>;

/** Private GET /api/social/me/creator-commitment?peek=1. Never mints a commitment. */
export const creatorPeekSchema = z.object({
  account_commitment: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  check_assignments: z.boolean(),
});
export type CreatorPeek = z.infer<typeof creatorPeekSchema>;

/** Private GET /api/social/me/creator-caps?inbox=1[&before=…]. No claim preparation. */
export const creatorInboxSchema = z.object({
  assigned: z.array(z.object({
    launchId: addressSchema, coin: financialPlainCoinTypeSchema, symbol: z.string().nullable(), iconUrl: z.string().nullable(),
  })).max(4),
  next: addressSchema.nullable(),
});
export type CreatorInbox = z.infer<typeof creatorInboxSchema>;

export const creatorCapsEligibilitySchema = z.looseObject({
  launch_id: addressSchema,
  claimant: addressSchema,
});
export type CreatorCapsEligibility = Readonly<z.infer<typeof creatorCapsEligibilitySchema>>;

export const creatorCapsClaimSchema = z.looseObject({
  launch_id: addressSchema,
  meme_type: financialPlainCoinTypeSchema,
  recipient: z.enum(["address", "account"]),
  claimant: addressSchema,
  fee: z.enum(["sponsored", "wallet"]),
  transaction_kind_bytes: base64Schema,
  sponsored: sponsorResponseSchema.nullable(),
  attestation_expires_at_ms: z.number().refine(Number.isSafeInteger).nullable(),
  /** The same transaction claims the fees the launch holds. Only with `?fees=1`; absent from a server that does not know it. */
  fees_claimed: z.boolean().optional(),
}).refine((claim) => claim.recipient === "account"
  ? claim.attestation_expires_at_ms !== null
  : claim.attestation_expires_at_ms === null);
export type CreatorCapsClaim = Readonly<z.infer<typeof creatorCapsClaimSchema>>;

/**
 * A launch's links as its creator edits them: the website, X, Telegram, docs and audit links the
 * coin page shows, stored with the launch's Blast publication.
 *
 * `GET /api/social/me/creator-links?launch_id=…` and `PUT /api/social/me/creator-links`
 * (`{ launch_id, …fields }`, each field as `PUT /api/social/sales/{id}/metadata` takes it: a string
 * sets it, blank or null clears it, absent leaves it): signed in with an account, `private, no-store`.
 * The editor is whoever can claim the launch's creator caps, or holds the claimed metadata cap: the
 * account linking the address creator, the account creator (its own commitment or its verified X
 * assignment), or the account linking the wallet that holds the claimed `CreatorMetadataCap`. Any of
 * the account's linked wallets counts, not only the Blast wallet a claim pays to. Never Blast's Post
 * Quantum worker, which only publishes the coin. Neither route touches the chain's name, symbol or
 * logo. The read never writes; the first write for a verified X assignment records its publication.
 *
 * Refusals: `400 invalid_request`, `403 not_creator_recipient`, `404 not_found` (no such launch, or no
 * Blast publication to hold its links), `409 claim_unavailable`, `422 invalid_link`,
 * `invalid_x_handle`, `invalid_telegram`, `503 service_unavailable`.
 *
 * Both answers carry `cover`, the coin page's banner, for the same editor to replace or remove:
 * `POST /api/social/me/creator-banner?launch_id=…` takes the sale cover's upload (`multipart/form-data`
 * with one `cover` file: PNG, JPEG or WebP, at most `SALE_COVER_MAX_BYTES`), re-encoded to the same
 * 1536 × 512 WebP; `DELETE` removes it. Both count in `social_create_logo`, take effect at once with
 * no wallet signature, and answer the banner as it is now. More refusals: `413 body_too_large`,
 * `422 invalid_cover` with its `reason`, `503 cover_upload_unavailable`.
 */
export const CREATOR_LINKS_READ_ROUTE = "GET /api/social/me/creator-links";
export const CREATOR_LINKS_ROUTE = "PUT /api/social/me/creator-links";
export const CREATOR_LINKS_PATH = "/api/social/me/creator-links";
export const CREATOR_BANNER_UPLOAD_ROUTE = "POST /api/social/me/creator-banner";
export const CREATOR_BANNER_DELETE_ROUTE = "DELETE /api/social/me/creator-banner";
export const CREATOR_BANNER_PATH = "/api/social/me/creator-banner";
export const CREATOR_LINK_FIELDS = ["site", "x_handle", "telegram", "docs_url", "audit_url"] as const;

const creatorBannerCoverSchema = z.looseObject({
  url: z.string().regex(/^https:\/\/\S{1,2040}$/),
  width: z.number(),
  height: z.number(),
  source: socialSaleCoverSourceSchema.nullish(),
}).nullable();

export const creatorBannerSchema = z.looseObject({ launch_id: addressSchema, cover: creatorBannerCoverSchema });
export type CreatorBanner = Readonly<z.infer<typeof creatorBannerSchema>>;

export const creatorLinksSchema = z.looseObject({
  launch_id: addressSchema,
  site: z.string(),
  x_handle: z.string(),
  telegram: z.string(),
  docs_url: z.string(),
  audit_url: z.string(),
  /** Absent from a server that cannot change a live coin's banner. */
  cover: creatorBannerCoverSchema.optional(),
});
export type CreatorLinks = Readonly<z.infer<typeof creatorLinksSchema>>;
