import { encodeCreatorClaimAttestation, encodeCreatorClaimMessage, type LaunchState } from "@interest-protocol/blast-sdk/launchpad";
import { normalizeStructTag, normalizeSuiAddress, toBase64, toHex } from "@mysten/sui/utils";

import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SponsorResponse } from "@blast/core/modules/presale/contracts/web-api.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import type { SocialTransferFee } from "@blast/core/modules/social/contracts/coins.ts";
import {
  CREATOR_BANNER_DELETE_ROUTE,
  CREATOR_BANNER_UPLOAD_ROUTE,
  CREATOR_CAPS_ELIGIBILITY_ROUTE,
  CREATOR_CAPS_ROUTE,
  CREATOR_COMMITMENT_ROUTE,
  CREATOR_LINK_FIELDS,
  CREATOR_LINKS_READ_ROUTE,
  CREATOR_LINKS_ROUTE,
  type CreatorBanner,
  type CreatorCapsClaim,
  type CreatorLinks,
  type CreatorCapsEligibility,
  type CreatorInbox,
  type CreatorPeek,
  type CreatorCommitment,
} from "@blast/core/modules/social/contracts/creator-claims.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readSocialJson, type SocialCaller, type SocialRequestContext, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import type { SponsorCaller } from "@blast/server/modules/sponsor/caller.ts";
import type { CreatorCapsChain } from "./chain.ts";
import type { ReadPublishedLaunch } from "@blast/server/modules/social/launch/reconcile.ts";
import { readLaunchCreatorXRecipient, recordLaunchPublished } from "@blast/server/modules/social/launch/store.ts";
import { draftImageKeyPrefix, launchDraftCoverFolder, newDraftImageKey, retireReplacedLaunchCover, scheduleRetiredLaunchMedia, type ReserveMediaCleanup } from "@blast/server/modules/social/launch/media.ts";
import type { StoredCover } from "@blast/server/modules/social/sales/contracts.ts";
import { SALE_COVER_IMAGE, readCoverUpload, storeCover, type SaleCoverStore } from "@blast/server/modules/social/sales/cover.ts";
import { publicCover } from "@blast/server/modules/social/sales/store.ts";
import { sanitizeSquareImage } from "@blast/server/modules/social/square-image.ts";
import { assignedCreatorCaps, hasCreatorAssignment } from "./inbox.ts";
import { creatorCommitmentOf, readCreatorCommitment } from "./commitment.ts";
import type { CreatorClaimSigner } from "./signer.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { normalizeSaleMetadata } from "@blast/core/modules/social/sales/validate.ts";
import { readAccountAddresses } from "@blast/server/modules/social/accounts/read-wallet-addresses.ts";
import { publicationDraftId, readCreatorLinks, writeCreatorBanner, writeCreatorLinks } from "./links.ts";

/**
 * The creator commitment and creator-caps routes (contract in `contracts/creator-claims.ts`).
 * The launch on chain determines the recipient. Account claims require server-verified identity.
 */

export type CreatorCapsSponsorRequest = Readonly<{ caller: SponsorCaller; sender: string; kindBytes: Uint8Array; ip: string; signal: AbortSignal }>;

export type CreatorClaimRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: a commitment minted a moment ago is read back at once. */
  database: () => ReadableDatabase;
  /** The released launchpad deployment's chain, or null while none is released: claiming is off. */
  chain: () => Promise<CreatorCapsChain | null>;
  /** The configured attestation signer, or null while none is: account claims are off. */
  signer: () => CreatorClaimSigner | null;
  /** The caller's Blast wallet: a Privy session's embedded Sui wallet, a wallet session's own address. */
  blastWallet: (caller: SocialCaller) => Promise<string | null>;
  linkedXSubject: (did: string) => Promise<string | null>;
  readPublishedLaunch: ReadPublishedLaunch;
  launchAssets?: () => SaleCoverStore | null;
  reserveMediaCleanup?: ReserveMediaCleanup;
  /** The presale sponsor's server-built `creator_caps`; throws its `PresaleRouteError`s. */
  sponsor: (request: CreatorCapsSponsorRequest) => Promise<SponsorResponse>;
  now?: () => number;
}>;

/** How long a signed account attestation verifies: long enough to sign and send, short enough to be useless once leaked. */
export const CREATOR_CLAIM_ATTESTATION_MS = 5 * 60_000;

const sameBytes = (left: Uint8Array, right: Uint8Array) => left.length === right.length && left.every((byte, index) => byte === right[index]);

/** A sponsor refusal in the route's own codes: its budgets are a rate limit, anything else is unavailable. */
function sponsorRefusal(error: unknown): never {
  if (!(error instanceof PresaleRouteError)) throw error;
  const limited = error.code === "budget_exceeded" || error.code === "rate_limited";
  throw new SocialRouteError(limited ? "rate_limited" : "service_unavailable", {
    extra: { reasons: ["sponsorship_unavailable"] },
    retryAfterSeconds: error.retryAfterSeconds ?? undefined,
  });
}

export function createCreatorClaimRoutes(dependencies: CreatorClaimRouteDependencies) {
  const { kit, database, chain, signer, blastWallet, linkedXSubject, sponsor } = dependencies;
  const now = dependencies.now ?? Date.now;

  async function verifyAccountRecipient(context: SocialRequestContext, launch: LaunchState, commitment: Uint8Array) {
    const caller = context.caller!;
    const db = database();
    const assignedX = await readLaunchCreatorXRecipient(db, launch.objectId, commitment);
    if (assignedX === null) {
      const own = await readCreatorCommitment(db, context.account!.account_id);
      if (own === null || !sameBytes(own, commitment)) {
        throw new SocialRouteError("not_creator_recipient");
      }
      return null;
    }

    if (caller.kind !== "privy" || !sameBytes(assignedX.creator_x_commitment, commitment)
      || (assignedX.published_launch_id !== null && assignedX.published_launch_id !== launch.objectId)) {
      throw new SocialRouteError("not_creator_recipient");
    }
    const subject = await linkedXSubject(caller.did).catch(() => {
      throw new SocialRouteError("service_unavailable");
    });
    if (subject !== assignedX.creator_x_subject) {
      throw new SocialRouteError("not_creator_recipient");
    }
    if (assignedX.published_launch_id === launch.objectId) return null;

    const proof = assignedX.creation && await dependencies.readPublishedLaunch(assignedX.creation, context.request.signal);
    if (!proof || proof.launchId !== launch.objectId || normalizeStructTag(proof.memeType) !== normalizeStructTag(launch.memeType)) {
      throw new SocialRouteError("not_creator_recipient");
    }
    return { accountId: assignedX.account_id, draftId: assignedX.draft_id, digest: assignedX.creation?.digest };
  }

  async function admittedSigner(reads: CreatorCapsChain, signal: AbortSignal): Promise<CreatorClaimSigner> {
    const key = signer();
    if (key === null || !(await reads.signerPublicKeys({ signal })).includes(Buffer.from(key.publicKey).toString("hex"))) {
      recordMetric("social.creator_caps", { outcome: "claim_unavailable", reason: key === null ? "no_signer" : "signer_mismatch" });
      throw new SocialRouteError("claim_unavailable");
    }
    return key;
  }

  async function accountAttestation(launch: LaunchState, commitment: Uint8Array, claimant: string, key: CreatorClaimSigner) {
    const expiresAtMs = now() + CREATOR_CLAIM_ATTESTATION_MS;
    const message = encodeCreatorClaimMessage({ memeType: launch.memeType, accountCommitment: commitment, claimant, expiryMs: BigInt(expiresAtMs) });
    return { attestation: encodeCreatorClaimAttestation(BigInt(expiresAtMs), await key.sign(message)), expiresAtMs };
  }

  async function eligibleClaim(context: SocialRequestContext, launchId: unknown) {
    if (typeof launchId !== "string" || !SUI_OBJECT_ID_PATTERN.test(launchId)) throw new SocialRouteError("invalid_request");
    const caller = context.caller!;
    const wallet = await blastWallet(caller);
    const claimant = wallet === null ? null : normalizeSuiAddress(wallet);

    const reads = await chain();
    if (reads === null) throw new SocialRouteError("claim_unavailable");
    const launch = await reads.launch(launchId);
    if (launch === null) throw new SocialRouteError("not_found");
    // The recipient is consumed by the claim or cleared by an administrator's reassignment.
    const recipient = launch.creatorRecipient;
    if (recipient === null) throw new SocialRouteError("creator_caps_claimed");
    const target = { caller, reads, launch };
    if (recipient.kind === "address") {
      if (claimant === null) throw new SocialRouteError("blast_wallet_missing");
      if (normalizeSuiAddress(recipient.address) !== claimant) throw new SocialRouteError("not_creator_recipient");
      return { ...target, claimant, recipient: "address" as const, account: null };
    }

    const assignment = await verifyAccountRecipient(context, launch, recipient.accountCommitment);
    const key = await admittedSigner(reads, context.request.signal);
    if (claimant === null) {
      throw new SocialRouteError("blast_wallet_missing", { extra: { reasons: ["creator_recipient_verified"] } });
    }
    return { ...target, claimant, recipient: "account" as const, account: { assignment, key, commitment: recipient.accountCommitment } };
  }

  const commitment = kit.route(
    { name: CREATOR_COMMITMENT_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
    async (context) => {
      const accountId = context.account!.account_id;
      const params = new URL(context.request.url).searchParams;
      if (params.has("peek")) {
        if (params.get("peek") !== "1" || params.size !== 1) throw new SocialRouteError("invalid_request");
        const db = database();
        const own = await readCreatorCommitment(db, accountId);
        return context.json({
          account_commitment: own ? toHex(own) : null,
          check_assignments: context.caller!.kind === "privy" && await hasCreatorAssignment(db, accountId),
        } satisfies CreatorPeek);
      }
      const own =
        (await readCreatorCommitment(database(), accountId)) ??
        (await context.transaction((social) => creatorCommitmentOf(social, accountId), { label: "social.creator_commitment" }));
      return context.json({ account_commitment: toHex(own) } satisfies CreatorCommitment);
    },
  );

  const eligibility = kit.route(
    { name: CREATOR_CAPS_ELIGIBILITY_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
    async (context) => {
      const params = new URL(context.request.url).searchParams;
      if (params.has("inbox")) {
        const before = params.get("before");
        if (params.get("inbox") !== "1" || (before !== null && !SUI_OBJECT_ID_PATTERN.test(before))
          || params.size !== (before === null ? 1 : 2)) throw new SocialRouteError("invalid_request");
        const accountId = context.account!.account_id;
        const db = database();
        const caller = context.caller!;
        const result = caller.kind === "privy" ? await assignedCreatorCaps(db, accountId, before, async () => {
          const reads = await chain();
          if (!reads) throw new SocialRouteError("claim_unavailable");
          await admittedSigner(reads, context.request.signal);
          return { chain: reads, subject: await linkedXSubject(caller.did) };
        }, context.request.signal) : { assigned: [], next: null };
        return context.json(result satisfies CreatorInbox);
      }
      const launchId = params.get("launch_id");
      const { launch, claimant } = await eligibleClaim(context, launchId);
      return context.json({ launch_id: launch.objectId, claimant } satisfies CreatorCapsEligibility);
    },
  );

  const caps = kit.route(
    { name: CREATOR_CAPS_ROUTE, auth: "account", account: "required", bucket: "social_claim", cache: "private" },
    async (context) => {
      const { launch_id: launchId } = await readSocialJson(context.request, ["launch_id"]);
      const { caller, claimant, reads, launch, recipient, account } = await eligibleClaim(context, launchId);
      const assignment = account?.assignment;
      if (assignment) {
        const outcome = await context.transaction(
          (social) => recordLaunchPublished(social, assignment.accountId, assignment.draftId, launch.objectId, assignment.digest),
          { label: "social.launch_published" },
        );
        if (outcome.kind !== "already" && outcome.kind !== "recorded") throw new SocialRouteError("not_creator_recipient");
        const store = dependencies.launchAssets?.() ?? null;
        await scheduleRetiredLaunchMedia(context, store, store, dependencies.reserveMediaCleanup);
      }

      const { signal } = context.request;
      // Blast pays for embedded wallets and wallet sessions alike.
      const fee: SocialTransferFee = "sponsored";
      const signed = account ? await accountAttestation(launch, account.commitment, claimant, account.key) : null;
      const labels = { recipient, fee };
      const attestation = signed?.attestation ?? null;
      const dryRun = async (fees: boolean) => {
        const built = await reads.kind({ launch, claimant, attestation, fees }, { signal });
        return { ...built, simulation: await reads.simulate(built.kindBytes, claimant, { signal }) };
      };
      // Fees that cannot be claimed or read now (a paused vault, a node's bad answer) never keep the creator from the caps.
      // Only a page that says the fees come along asks for them: the reader is told all a claim pays out.
      const asked = new URL(context.request.url).searchParams.get("fees") === "1";
      const withFees = asked ? await dryRun(true).catch(() => null) : null;
      const feesRefused = asked && (withFees === null || (withFees.simulation.status === "failure" && withFees.fees));
      const claim = !withFees || feesRefused ? await dryRun(false) : withFees;
      if (feesRefused && claim.simulation.status === "success") {
        const reason = withFees?.simulation.status === "failure" ? withFees.simulation.reason : "unreadable";
        recordMetric("social.creator_caps", { outcome: "fees_left_out", reason, ...labels });
      }
      const { kindBytes, simulation } = claim;
      if (simulation.status === "failure") {
        recordMetric("social.creator_caps", { outcome: "dry_run_failed", reason: simulation.reason, ...labels });
        throw new SocialRouteError("nothing_to_claim");
      }
      const sponsored = await sponsor({ caller, sender: claimant, kindBytes, ip: context.client.rateKey, signal }).catch(sponsorRefusal);
      recordMetric("social.creator_caps", { outcome: "prepared", ...labels });
      return context.json({
        launch_id: launch.objectId,
        meme_type: launch.memeType,
        recipient,
        claimant,
        fee,
        transaction_kind_bytes: toBase64(kindBytes),
        sponsored,
        attestation_expires_at_ms: signed?.expiresAtMs ?? null,
        fees_claimed: claim.fees,
      } satisfies CreatorCapsClaim);
    },
  );

  /** An account creator edits as itself or as its verified X assignment; see `linkEditor`. */
  async function accountLinkEditor(context: SocialRequestContext, launch: LaunchState, commitment: Uint8Array, write: boolean) {
    const assignment = await verifyAccountRecipient(context, launch, commitment);
    if (assignment && !write) return { launch, draftId: assignment.draftId };
    if (assignment) {
      const outcome = await context.transaction(
        (social) => recordLaunchPublished(social, assignment.accountId, assignment.draftId, launch.objectId),
        { label: "social.launch_published" },
      );
      if (outcome.kind !== "already" && outcome.kind !== "recorded") throw new SocialRouteError("not_creator_recipient");
    }
    return { launch, draftId: null };
  }

  /**
   * The launch whose links and banner the caller may edit: the caller can claim its creator caps (the address
   * creator is one of the account's wallets, or the account creator is the account itself or its
   * verified X assignment), or one of the account's wallets holds its claimed metadata cap. A write
   * records an X assignment's publication to the account first, as the claim does; a read never
   * writes, and names the assignment's unrecorded draft instead.
   */
  async function linkEditor(context: SocialRequestContext, launchId: unknown, write: boolean): Promise<Readonly<{ launch: LaunchState; draftId: string | null }>> {
    if (typeof launchId !== "string" || !SUI_OBJECT_ID_PATTERN.test(launchId)) throw new SocialRouteError("invalid_request");
    const reads = await chain();
    if (reads === null) throw new SocialRouteError("claim_unavailable");
    const launch = await reads.launch(launchId);
    if (launch === null) throw new SocialRouteError("not_found");
    const accountId = context.account!.account_id;
    const recipient = launch.creatorRecipient;
    if (recipient?.kind === "account") return accountLinkEditor(context, launch, recipient.accountCommitment, write);
    const editor = recipient?.kind === "address" ? recipient.address
      : launch.creatorMetadataCapId && await reads.addressOwner(launch.creatorMetadataCapId, { signal: context.request.signal });
    const wallets = editor ? await readAccountAddresses(database(), accountId) : [];
    if (!editor || !wallets.some((wallet) => normalizeSuiAddress(wallet) === normalizeSuiAddress(editor))) {
      throw new SocialRouteError("not_creator_recipient");
    }
    return { launch, draftId: null };
  }

  const readLinks = kit.route(
    { name: CREATOR_LINKS_READ_ROUTE, auth: "account", account: "required", bucket: "social_read", cache: "private" },
    async (context) => {
      const params = new URL(context.request.url).searchParams;
      if (params.size !== 1) throw new SocialRouteError("invalid_request");
      const { launch, draftId } = await linkEditor(context, params.get("launch_id"), false);
      const links = await readCreatorLinks(database(), launch.objectId, draftId);
      if (links === null) throw new SocialRouteError("not_found");
      return context.json(links satisfies CreatorLinks);
    },
  );

  const writeLinks = kit.route(
    { name: CREATOR_LINKS_ROUTE, auth: "account", account: "required", bucket: "social_account_update", cache: "private" },
    async (context) => {
      const body = await readSocialJson(context.request, ["launch_id"], CREATOR_LINK_FIELDS);
      const { launch } = await linkEditor(context, body.launch_id, true);
      const normalized = normalizeSaleMetadata(Object.fromEntries(CREATOR_LINK_FIELDS.filter((field) => field in body).map((field) => [field, body[field]])));
      if (!normalized.ok) {
        if ("invalid" in normalized) throw new SocialRouteError("invalid_request");
        throw new SocialRouteError(normalized.refusal.code, { extra: { field: normalized.refusal.field } });
      }
      const links = await context.transaction(
        (social) => writeCreatorLinks(social, launch.objectId, normalized.values),
        { label: "social.creator_links_write" },
      );
      if (links === null) throw new SocialRouteError("not_found");
      recordMetric("social.creator_links", { outcome: "written" });
      return context.json(links satisfies CreatorLinks);
    },
  );

  /** Who may edit is settled before the upload is read: a stranger's picture is never decoded or stored. */
  async function bannerDraft(context: SocialRequestContext) {
    const params = new URL(context.request.url).searchParams;
    if (params.size !== 1) throw new SocialRouteError("invalid_request");
    const { launch } = await linkEditor(context, params.get("launch_id"), true);
    const draftId = await publicationDraftId(database(), launch.objectId);
    if (draftId === null) throw new SocialRouteError("not_found");
    return { launchId: launch.objectId, draftId };
  }

  async function setBanner(context: SocialRequestContext, launchId: string, cover: StoredCover | null) {
    const stored = await context.transaction((social) => writeCreatorBanner(social, launchId, cover), { label: "social.creator_banner_write" });
    if (!stored) throw new SocialRouteError("not_found");
    recordMetric("social.creator_banner", { outcome: cover ? "written" : "removed" });
    return context.json({ launch_id: launchId, cover: publicCover(cover) } satisfies CreatorBanner);
  }

  const uploadBanner = kit.route(
    { name: CREATOR_BANNER_UPLOAD_ROUTE, auth: "account", account: "required", bucket: "social_create_logo", cache: "private" },
    async (context) => {
      const store = dependencies.launchAssets?.() ?? null;
      if (!store) throw new SocialRouteError("cover_upload_unavailable");
      const { launchId, draftId } = await bannerDraft(context);
      const { bytes, declared } = await readCoverUpload(context.request);
      const sanitized = await sanitizeSquareImage(bytes, declared, SALE_COVER_IMAGE);
      if (!sanitized.ok) throw new SocialRouteError("invalid_cover", { extra: { reason: sanitized.reason } });
      const folder = launchDraftCoverFolder(draftId);
      const cover = await storeCover(store, folder, sanitized, newDraftImageKey(draftImageKeyPrefix(folder, sanitized.bytes)));
      if (!cover) throw new SocialRouteError("cover_upload_unavailable");
      return setBanner(context, launchId, cover).catch(async (error: unknown) => {
        // A later drain removes the picture, unless the write did land and the page shows it.
        await context.transaction((social) => retireReplacedLaunchCover(social, draftId, cover.url), { label: "social.creator_banner_unused" }).catch(() => undefined);
        throw error;
      });
    },
  );

  const removeBanner = kit.route(
    { name: CREATOR_BANNER_DELETE_ROUTE, auth: "account", account: "required", bucket: "social_create_logo", cache: "private" },
    async (context) => setBanner(context, (await bannerDraft(context)).launchId, null),
  );

  return Object.freeze({ commitment, eligibility, caps, readLinks, writeLinks, uploadBanner, removeBanner });
}

export type CreatorClaimRoutes = ReturnType<typeof createCreatorClaimRoutes>;
