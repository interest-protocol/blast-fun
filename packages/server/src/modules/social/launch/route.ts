import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { randomBytes } from "node:crypto";

import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import {
  SOCIAL_LAUNCH_COVER_PATH,
  SOCIAL_LAUNCH_LOGO_PATH,
  SOCIAL_LAUNCH_PATH,
  SOCIAL_LAUNCH_PUBLISH_PATH,
  SOCIAL_LAUNCH_PUBLISHED_PATH,
} from "@blast/core/modules/backend-api/private/social-launch-contracts.ts";
import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { deploymentFingerprint, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SimulationError } from "@mysten/sui/client";
import { TransactionDataBuilder, Transaction } from "@mysten/sui/transactions";
import { fromBase64, isValidStructTag, isValidSuiObjectId, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { recordMetric, timed } from "@blast/core/lib/metrics.ts";
import { shortOfOwnCoin } from "@blast/core/lib/sui/errors.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { catalogQuoteTypes, CREATE_DRAFT_ID_PATTERN } from "@blast/core/modules/social/contracts/create.ts";
import {
  INITIAL_LAUNCH_GAS_RESERVE_MIST,
  LAUNCH_RECIPIENT_CAPABILITY,
  LAUNCH_CATALOG_QUOTES_CAPABILITY,
  LAUNCH_DRAFT_GENERATION_CAPABILITY,
  LAUNCH_DRAFT_RECOVERY_CAPABILITY,
  LAUNCH_COIN_PUBLISHED_CAPABILITY,
  LAUNCH_FEE_CAPABILITY,
  LAUNCH_POST_QUANTUM_CAPABILITY,
  LAUNCH_PROGRESS_CAPABILITY,
  LAUNCH_RECOVERY_CAPABILITY,
  launchFeeSchema,
  launchPostQuantumDeliverySchema,
  launchPostQuantumTermsSchema,
  launchCreationStampSchema,
  launchDraftAbandonRequestSchema,
  launchGasReserve,
  LAUNCH_DRAFT_BODY_LIMIT_BYTES,
  LAUNCH_DRAFT_LIMIT,
  LAUNCH_PUBLISH_BODY_LIMIT_BYTES,
  LAUNCH_PUBLISH_QUOTE_FIELDS,
  LAUNCH_PUBLISH_STEPS,
  launchShowImagesSchema,
  SOCIAL_LAUNCH_DRAFT_COVER_DELETE_ROUTE,
  SOCIAL_LAUNCH_DRAFT_COVER_ROUTE,
  SOCIAL_LAUNCH_DRAFT_DELETE_ROUTE,
  SOCIAL_LAUNCH_DRAFT_LOGO_ROUTE,
  SOCIAL_LAUNCH_DRAFT_PUBLISH_ROUTE,
  SOCIAL_LAUNCH_DRAFT_PUBLISHED_ROUTE,
  SOCIAL_LAUNCH_DRAFT_READ_ROUTE,
  SOCIAL_LAUNCH_DRAFT_SAVE_ROUTE,
  SOCIAL_LAUNCH_DRAFTS_ROUTE,
  type LaunchFunding,
  type LaunchDraftList,
  type LaunchDraftResponse,
  type LaunchPostQuantumTerms,
  type LaunchPublishCoin,
  type LaunchPublishPlan,
  type LaunchPublishStep,
} from "@blast/core/modules/social/contracts/launch.ts";
import { launchCreatorFeeRecipient, launchIssues, launchVenueTiers, LaunchDraftShapeError, parseLaunchDraft, parseStoredLaunchDraft, sameLaunchDraft, type LaunchDraft, type LaunchRules, type LaunchVenue } from "@blast/core/modules/social/launch/model.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { buildAfterStep } from "@blast/server/modules/social/route-kit/after-step.ts";
import { readSocialBody, type SocialRequestContext, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { sponsorAccountKey, type SponsorCaller } from "@blast/server/modules/sponsor/caller.ts";
import { socialInput } from "@blast/server/modules/social/route-kit/validation.ts";
import type { BlockedTermFinder } from "@blast/server/modules/social/accounts/creation.ts";
import { CREATE_LOGO_IMAGE } from "@blast/server/modules/social/create/logo.ts";
import type { LaunchAssetRemover, LaunchAssetStore } from "@blast/server/modules/launch-assets/store.ts";
import { ACCOUNT_COMMITMENT_BYTES } from "@blast/server/modules/social/creator-claims/commitment.ts";
import type { LandedPlan, LandedPlanRead, ReadPublishedLaunch } from "@blast/server/modules/social/launch/reconcile.ts";
import { launchRulesForClient } from "./rules.ts";
import { deploymentIdentity, observeSuperseded } from "./superseded.ts";
import { launchStepTransaction, type LaunchFee, type LaunchStepInput } from "@blast/server/modules/social/launch/chain.ts";
import {
  assertRoutedLaunchRuns,
  assertRoutingCurrent,
  launchDirectCreationFee,
  launchPaymentQuoteIds,
  launchSpendNeeds,
  launchSpendSui,
  openLaunchRouting,
  routedCoins,
  paysAsAsked,
  routedPayments,
  routesSui,
  routingExpiresAtMs,
  type LaunchPaymentQuoteIds,
  type LaunchRouting,
  type LaunchSpendNeed,
  type LaunchRoutingDependencies,
} from "@blast/server/modules/social/launch/routed-payment.ts";
import type { MemeBytecodeInput, MemeTemplate } from "@blast/server/modules/social/launch/meme-template.ts";
import {
  abandonLaunchDraft,
  adoptLandedPlan,
  changeLaunchFirstBuy,
  deleteLaunchDraft,
  listLaunchDrafts,
  type LaunchDraftClient,
  readLaunchDraft,
  readLaunchRecovery,
  readRecoveredDrafts,
  recordLaunchCoin,
  recordLaunchPublished,
  reopenLaunchDraft,
  saveLaunchDraft,
  saveLaunchPublication,
  checkPostQuantumAllowance,
  saveWorkerDelivery,
  type LaunchCreatorX,
  type LaunchPublication,
  type PostQuantumPublication,
  type LaunchStepPlan,
  setLaunchCover,
  setLaunchLogo,
  setLaunchPool,
  type LaunchCoverChange,
  type LaunchDraftRow,
  type CreationReads,
  type LaunchReplacement,
  readAdoptableCreations,
  stampSupersededReads,
  storedCoinType,
  type SupersededPlanRow,
} from "@blast/server/modules/social/launch/store.ts";
import { SALE_COVER_IMAGE, readCoverUpload, storeCover, type SaleCoverStore } from "@blast/server/modules/social/sales/cover.ts";
import { publicCover } from "@blast/server/modules/social/sales/store.ts";
import { imageFingerprint, sanitizeSquareImage, storeSquareImage } from "@blast/server/modules/social/square-image.ts";
import { draftLogoFolder, launchDraftCoverFolder, retireRefusedLaunchMedia, scheduleRetiredLaunchMedia, type ReserveMediaCleanup } from "./media.ts";
import { SUI_COIN_TYPE, SUI_FEE_RESERVE_ATOMS } from "@blast/core/lib/sui/coin-types.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { deliverPostQuantum, paymentTransaction, renewPayment, settlePrepayment } from "./prepayment.ts";
import { readWorkerPublication, type PostQuantumPublisher } from "./post-quantum.ts";

export type SocialLaunchRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** What the deployed launchpad fixes now; a failed read is `service_unavailable`. */
  rules: () => Promise<LaunchRules>;
  /** The released mainnet deployment launches are built against, or null before one exists. */
  deployment: () => BlastDeployment | null;
  canPublish: (deployment: BlastDeployment, venue: LaunchVenue) => Promise<boolean>;
  logoStore: () => (LaunchAssetStore & LaunchAssetRemover) | null;
  reserveMediaCleanup?: ReserveMediaCleanup;
  coverStore: () => SaleCoverStore | null;
  template: MemeTemplate | null;
  /** The account's wallet addresses (the publishing wallet must be one of them). */
  wallets: (accountId: string) => Promise<readonly string[]>;
  /** The account's creator commitment, minted on first use (LP-16). */
  commitment: (context: SocialRequestContext, accountId: string) => Promise<Uint8Array>;
  /** The launch's Meme type, read from the chain, or null when no such launch exists. */
  launchMemeType: (launchId: string) => Promise<string | null>;
  readPublishedLaunch: ReadPublishedLaunch;
  /**
   * What the chain holds of a replaced creation (`readLandedPlan`). Without it
   * a late landing is found only by the backend's sweep.
   */
  readLandedPlan?: (row: SupersededPlanRow, signal: AbortSignal) => Promise<LandedPlanRead>;
  resolveCreatorX: (handle: string, signal: AbortSignal) => Promise<string | null>;
  canAssignCreatorX: (signal: AbortSignal) => Promise<boolean>;
  /** Until the node that builds the steps shows this one, or its time is up (`waitForStep`). */
  stepShown: (digest: string, signal: AbortSignal) => Promise<void>;
  /** Pins all wallet gas references before any publication plan is returned. */
  preparePublication: (transaction: Transaction) => Promise<Readonly<{ transaction: string; digest: string }>>;
  /** Null while unknown; only a confirmed failure permits replacing pinned bytes. */
  /** `accountKey` is the caller's `sponsorAccountKey`: a sponsored step's reservation is keyed by it. */
  publicationStatus: (publication: LaunchStepPlan, creator: string, accountKey: string | null, revokeUnsubmitted?: boolean) => Promise<"failed" | "pending" | "confirmed">;
  /** Effect-derived coin of the stored, successful publication. Never client assertions. */
  publicationCoin: (publication: LaunchPublication) => Promise<LaunchPublishCoin>;
  findBlockedTerm: BlockedTermFinder;
  /**
   * The creating wallet's balance of `coinType`, in atomic units, or null when
   * it cannot be read. Without it the launch's own funds are not checked before
   * the coin is published, and a creator can still only learn of a shortfall
   * when a later step is built.
   */
  ownedBalance?: (owner: string, coinType: string, signal: AbortSignal) => Promise<bigint | null>;
  /**
   * Sponsors only the transaction this route built, after checking the draft
   * and creator. `validBeforeMs` caps the reservation: a routed step's quotes
   * expire, and bytes swapping on them must not outlive them for long.
   */
  sponsorCreation?: (request: Readonly<{ caller: SponsorCaller; sender: string; transaction: Transaction; ip: string; signal: AbortSignal; validBeforeMs?: number }>) => Promise<NonNullable<LaunchPublishStep["sponsorship"]>>;
  /**
   * The live references of owned objects (null for one that is gone or not
   * owned by an address). `create_launch` builds its ticket and sealed cap
   * from these rather than the publish-time references: a step that executed
   * and aborted still bumped both, and only the node knows their versions now.
   * Without it the references must equal the published ones, as before.
   */
  ownedObjectRefs?: (objectIds: readonly string[], signal: AbortSignal) => Promise<readonly (Readonly<{ object_id: string; version: string; digest: string; owner: string }> | null)[]>;
  postQuantumPublisher?: PostQuantumPublisher | null;
  /** The publisher's terms at the price the admin website set. Without it they are the publisher's own. */
  postQuantumTerms?: (terms: LaunchPostQuantumTerms) => Promise<LaunchPostQuantumTerms>;
  /** What launching a coin costs now, and where it is paid. Without it launching is free. */
  launchFee?: Readonly<{ treasury: string; currentMist: () => Promise<bigint> }> | null;
  requirePrepayment?: boolean;
  database?: () => ReadableDatabase;
  /**
   * Pay-any-coin for `publish_coin` and `create_launch` (`routed-payment.ts`): the trade router,
   * chain, quote key and Blast wallet resolver the trade routes use. Without
   * it a body carrying a quote id is refused.
   */
  routedPayment?: LaunchRoutingDependencies;
}>;

type Context = SocialRequestContext;

/** The most a request waits on the chain for a draft's replaced digests, how many it reads at once, and how many in all. */
const SUPERSEDED_READ_MS = 8_000;
const SUPERSEDED_READ_BATCH = 16;
const SUPERSEDED_READ_LIMIT = 64;
/** The ticket check's share of that time, so a slow one leaves the rest to the creations. */
const TICKET_READ_MS = 2_000;

const LAUNCH_PATHS = [SOCIAL_LAUNCH_PATH, SOCIAL_LAUNCH_LOGO_PATH, SOCIAL_LAUNCH_COVER_PATH, SOCIAL_LAUNCH_PUBLISHED_PATH, SOCIAL_LAUNCH_PUBLISH_PATH] as const;

const testQuotes = TEST_SUI_COIN_TYPES.map((type) => type.toLowerCase());

function draftClient(request: Request): LaunchDraftClient {
  const params = new URL(request.url).searchParams;
  return {
    recipient: params.get(LAUNCH_RECIPIENT_CAPABILITY) === "1",
    hiddenQuotes: params.get(LAUNCH_CATALOG_QUOTES_CAPABILITY) === "1" ? testQuotes : [...catalogQuoteTypes().map((type) => type.toLowerCase()), ...testQuotes],
  };
}

/** Whether the client reads `recovery`, `recovered` and a refusal's `published_launch_id`. */
const readsRecovery = (request: Request): boolean => new URL(request.url).searchParams.get(LAUNCH_RECOVERY_CAPABILITY) === "1";

function draftIdOf(request: Request): string {
  const pathname = new URL(request.url).pathname;
  const id = LAUNCH_PATHS.map((path) => routeSegments(path, pathname)).find((segments) => segments !== null)?.id ?? "";
  socialInput(z.string().regex(CREATE_DRAFT_ID_PATTERN), id, "not_found");
  return id;
}

async function readJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new SocialRouteError("invalid_request");
  const bytes = await readSocialBody(request, maxBytes);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new SocialRouteError("invalid_request");
  }
  return socialInput(z.record(z.string(), z.unknown()), value);
}

function exactKeys(body: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void {
  socialInput(z.strictObject(Object.fromEntries([
    ...required.map((key) => [key, z.unknown().nonoptional()]),
    ...optional.map((key) => [key, z.unknown().optional()]),
  ])), body);
}

const versionOf = (value: unknown): number => socialInput(z.number().int().min(0).max(2_147_483_647), value);

/**
 * A 128-bit content fingerprint followed by a fresh 128-bit suffix fits the
 * existing hex key format. Compare the fingerprint only with the object the
 * draft already references. Reusing an unattached key would race deletion.
 */
function draftImageKeyPrefix(folder: string, bytes: Buffer, motion?: Buffer): string {
  return `${folder}/${imageFingerprint(bytes, motion).slice(0, 32)}`;
}

function newDraftImageKey(prefix: string): string {
  return `${prefix}${randomBytes(16).toString("hex")}.webp`;
}

function mediaVersionOf(request: Request): number | null {
  const value = new URL(request.url).searchParams.get("version");
  if (value === null) return null;
  return versionOf(Number(socialInput(z.string().regex(/^[1-9]\d{0,9}$/), value)));
}

function draftOf(value: unknown): LaunchDraft {
  try {
    return parseLaunchDraft(value);
  } catch (error) {
    if (error instanceof LaunchDraftShapeError) throw new SocialRouteError("invalid_request", { extra: { field: error.field } });
    throw error;
  }
}

/** The draft a row reads as now: its stored body, on a venue its coin can still launch on (`launchableVenue`). */
function storedDraftOf(row: LaunchDraftRow, rules: LaunchRules): LaunchDraft {
  const draft = parsedBodyOf(row.body, rules);
  const pinned = (row.publication !== null || row.coinType !== null) && row.publishedLaunchId === null;
  return pinned ? launchableVenue(draft, rules) : draft;
}

/**
 * A coin already published with Cetus chosen moves to Bluefin while Cetus is
 * closed: its creator cannot edit the draft any more, and the coin itself
 * names no venue. It keeps its pool fee where Bluefin has it, else takes the
 * highest (as the page does for an editable draft).
 *
 * Closed means no quote is listed at all, which `readCetusTiers` answers only
 * for an adapter older than Cetus requires. Bytes built on that adapter abort
 * for good, which is what lets `savedPlan` replace them. A quote Cetus alone
 * does not take keeps an empty list and may return, so it moves nothing, and
 * neither do tiers that could not be read (`null`).
 */
function launchableVenue(draft: LaunchDraft, rules: LaunchRules): LaunchDraft {
  if (draft.venue !== "cetus" || rules.cetus_tiers === null || Object.keys(rules.cetus_tiers).length > 0) return draft;
  const fees = launchVenueTiers(rules, "bluefin", draft.quote_type).map(([, fee]) => fee);
  const highest = fees.at(-1);
  if (highest === undefined) return draft;
  return { ...draft, venue: "bluefin", pool_fee: fees.includes(draft.pool_fee) ? draft.pool_fee : highest };
}

/** Why a wallet-fee plan nobody has submitted is replaced, with its metric outcome, or null when it stays (`savedPlan`). */
function unsignedReplacement(plan: Readonly<{ venueLeft: boolean; unrouted: boolean; routeExpired: boolean; needsDigest: boolean }>): Readonly<{ reason: LaunchReplacement["reason"]; outcome: string }> | null {
  if (plan.venueLeft) return { reason: "expired", outcome: "closed_venue_plan_replaced" };
  if (plan.needsDigest) return null;
  if (plan.unrouted) return { reason: "unrouted", outcome: "unrouted_plan_replaced" };
  return plan.routeExpired ? { reason: "route_expired", outcome: "routed_plan_expired" } : null;
}

/**
 * Refuses the plan a publish stored, or found stored first by another tab, when
 * this request must not sign it: one built for another deployment, or one that
 * spends otherwise than the request's own quotes (`paysOtherwise`).
 */
function assertStoredPlan(stored: LaunchStepPlan, fingerprint: string, routing: LaunchRouting | null): void {
  if (stored.plan.deployment_fingerprint !== fingerprint) {
    throw new SocialRouteError("publish_unavailable", { extra: { reasons: ["launchpad_not_deployed"] } });
  }
  if (paysOtherwise(stored, routing)) throw planAlreadyBuilt(stored, routing);
}

/**
 * Whether a stored step spends other coins than this request's quotes, or their absence, say, or clearly more of one:
 * the creator reviewed something else. A swap stored before its payments were remembered counts as another.
 */
function paysOtherwise(stored: LaunchStepPlan, routing: LaunchRouting | null): boolean {
  if (stored.routeExpiresAtMs === undefined) return routing !== null;
  return !routing || !stored.payments || !paysAsAsked(stored.payments, routedPayments(routing));
}

/** Names the leg a stored step pays another way, by its quote field. */
function planAlreadyBuilt(stored: LaunchStepPlan, routing: LaunchRouting | null): SocialRouteError {
  const [, firstBuy] = routing ? routedPayments(routing) : stored.payments ?? [null, null];
  return new SocialRouteError("invalid_request", { extra: { field: firstBuy === null ? "fee_quote_id" : "first_buy_quote_id", reason: "plan_already_built" } });
}

/** The saved steps' digests, so another device of the account can find a launch that landed but was never recorded. No bytes to sign. */
function launchProgress({ creator, steps }: LaunchPublication): NonNullable<LaunchDraftResponse["launch_progress"]> {
  const step = (saved: LaunchStepPlan | undefined) => saved && {
    digest: saved.digest, package: saved.plan.launchpad_original_package_id, corePackage: saved.plan.core_original_package_id,
  };
  return { creator, publish_coin: step(steps.publish_coin), create_launch: step(steps.create_launch) };
}

/** Whether the draft reads on another venue than the one it was stored with. */
function hasLeftVenue(row: LaunchDraftRow, rules: LaunchRules): boolean {
  return storedDraftOf(row, rules).venue !== parsedBodyOf(row.body, rules).venue;
}

/** Whether `draft` is the one this row holds, `change` aside. A page opened before its venue closed still sends the venue it was stored with. */
function sameStoredDraft(row: LaunchDraftRow, rules: LaunchRules, draft: LaunchDraft, change: Partial<LaunchDraft> = {}): boolean {
  return [storedDraftOf(row, rules), parsedBodyOf(row.body, rules)].some((held) => sameLaunchDraft({ ...held, ...change }, draft));
}

function parsedBodyOf(value: unknown, rules: LaunchRules): LaunchDraft {
  try {
    return parseStoredLaunchDraft(value, rules);
  } catch (error) {
    if (error instanceof LaunchDraftShapeError) {
      recordMetric("social.launch", { operation: "read", outcome: "stored_draft_invalid" });
      throw new SocialRouteError("service_unavailable");
    }
    throw error;
  }
}

const objectId = (value: unknown): string => socialInput(z.string().refine((id) => isValidSuiObjectId(id)), value).toLowerCase();
const decimal = (value: unknown): string => socialInput(z.string().regex(/^[1-9][0-9]{0,19}$/), value);
const digest = (value: unknown): string => socialInput(z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/), value);

/** The earlier steps' coin, exactly as a step needs it, normalized. */
function coinOf(value: unknown, step: (typeof LAUNCH_PUBLISH_STEPS)[number]): LaunchPublishCoin {
  const raw = socialInput(z.record(z.string(), z.unknown()), value);
  const coinType = socialInput(z.string().max(512).refine((type) => isValidStructTag(type)), raw.coin_type);
  const currency = socialInput(z.record(z.string(), z.unknown()), raw.currency);
  if (step === "register_currency") {
    return { coin_type: normalizeStructTag(coinType), currency: { object_id: objectId(currency.object_id), version: decimal(currency.version), digest: digest(currency.digest) } };
  }
  const owned = (value: unknown) => {
    const ref = socialInput(z.record(z.string(), z.unknown()), value);
    return { object_id: objectId(ref.object_id), version: decimal(ref.version), digest: digest(ref.digest) };
  };
  return {
    coin_type: normalizeStructTag(coinType),
    ticket: owned(raw.ticket),
    sealed_treasury_cap: owned(raw.sealed_treasury_cap),
    currency: { object_id: objectId(currency.object_id), initial_shared_version: decimal(currency.initial_shared_version) },
  };
}

/**
 * What the launch itself spends from the creating wallet, and the refusal for
 * each, in the order they are checked: the creation fee, always in SUI, then
 * the creator's first buy on top of it, in the draft's quote coin. The network
 * fee is not here — a step's gas is not known until the transaction is built —
 * but it is SUI too, so a wallet short of it is refused with the fee's code.
 * A leg a sealed trade quote funds spends that quote's input instead
 * (`launchSpendNeeds`), with the same code.
 *
 * Two codes, because the two have different answers. A wallet that cannot
 * cover the fee can only be funded; one that cannot cover the first buy can
 * lower it instead, and the coin that buy is made in is USDC or WAL as often
 * as SUI, so its wording names no coin.
 */
function launchOwnNeeds(draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null = null) {
  return launchSpendNeeds(draft, rules, routing);
}

/**
 * The publish body's step and its own fields. Sealed trade quote ids only on
 * `publish_coin`, which weighs the wallet in the coins they spend, and on
 * `create_launch`, which swaps them (`routed-payment.ts`).
 */
export function publishRequestOf(body: Readonly<Record<string, unknown>>) {
  const step = socialInput(z.enum([...LAUNCH_PUBLISH_STEPS, "post_quantum"]), body.step);
  const fee = socialInput(z.enum(["wallet", "sponsored"]).optional(), body.fee) ?? "wallet";
  const quotes = launchPaymentQuoteIds(body);
  const quoteField = LAUNCH_PUBLISH_QUOTE_FIELDS.find((field) => body[field] !== undefined);
  if (step === "post_quantum") {
    if (body.coin !== undefined || body.launch_fee !== undefined || fee !== "wallet") throw new SocialRouteError("invalid_request");
    if (quoteField) throw new SocialRouteError("invalid_request", { extra: { field: quoteField } });
    return { step, prepay: body.prepay === true, terms: socialInput(launchPostQuantumTermsSchema, body.post_quantum) } as const;
  }
  if (body.post_quantum !== undefined || body.prepay !== undefined) throw new SocialRouteError("invalid_request");
  if (quoteField && step === "register_currency") throw new SocialRouteError("invalid_request", { extra: { field: quoteField } });
  // A draft part-published while Blast still paid keeps its original fee mode.
  return { step, fee, quotes, launchFee: socialInput(launchFeeSchema.optional(), body.launch_fee) } as const;
}

/** How long past its quotes' expiry a routed step's sponsor reservation may live: signing and submitting take a moment. */
const ROUTED_SPONSOR_GRACE_MS = 5_000;

/** A built step as the draft stores it; a routed one carries its quotes' expiry (`savedPlan`). */
function stepPlan(digest: string, plan: LaunchPublishPlan, routing: LaunchRouting | null): LaunchStepPlan {
  return routing ? { digest, plan, routeExpiresAtMs: routingExpiresAtMs(routing), payments: routedPayments(routing) } : { digest, plan };
}

function feeAtLaunch(publication: LaunchPublication | null) {
  const worker = publication?.postQuantum;
  if (!worker?.prepayment) return worker;
  if (worker.prepayment.state !== "paid" || !worker.delivery) throw new SocialRouteError("draft_incomplete");
  return undefined;
}

/** The rules with what Blast itself charges added to the contract's creation fee: what the creator pays to launch. */
function withFee(rules: LaunchRules, mist: bigint | string): LaunchRules {
  return { ...rules, creation_fee: String(BigInt(rules.creation_fee) + BigInt(mist)) };
}

function fundingRefusal(balance: bigint | null, gas: bigint | null, launch: bigint, kind: LaunchFunding["kind"] = "gas"): SocialRouteError {
  const funding: LaunchFunding = { kind, balance_mist: balance?.toString() ?? null, gas_mist: gas?.toString() ?? null, launch_mist: launch.toString() };
  return new SocialRouteError("insufficient_gas", { extra: { funding } });
}

/** When the creation fee itself blocks a build, keep the full reserve until the node can price the step. */
function creationFundingRefusal(balance: bigint | null, fee: "wallet" | "sponsored", draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null = null): SocialRouteError {
  const launch = launchSpendSui(draft, rules, routing);
  return fee === "wallet" ? fundingRefusal(balance, INITIAL_LAUNCH_GAS_RESERVE_MIST, launch)
    : fundingRefusal(balance, null, launch, "creation_fee");
}

/**
 * The refusal for the first launch amount the wallet cannot cover: a routed
 * leg keeps its code and names the coin its quote spends; a direct fee is
 * the funding refusal; a direct first buy is its own code.
 */
function shortfallRefusal(need: LaunchSpendNeed, balance: bigint, fee: "wallet" | "sponsored", draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null): SocialRouteError {
  recordMetric("social.launch", { operation: "publish", outcome: need.code });
  if (need.routed) return routedShortfall(need, balance);
  if (need.code === "insufficient_gas") return creationFundingRefusal(balance, fee, draft, rules, routing);
  return new SocialRouteError(need.code);
}

/** A routed leg the wallet cannot fund: its code, the coin its quote spends, and both figures in that coin's atoms. */
function routedShortfall(need: LaunchSpendNeed, available: bigint | null): SocialRouteError {
  return new SocialRouteError(need.code, { extra: {
    payment_coin: need.coinType, required_atoms: need.amount.toString(), available_atoms: available?.toString() ?? null,
  } });
}

/**
 * The SUI a routed step keeps in the wallet after the launch's own SUI when a
 * quote swaps SUI: the reserve, or the step's own gas when the wallet pays it
 * and that is more. Null when no quote swaps SUI: the step's ordinary gas
 * rule stands alone.
 */
function routedSuiReserve(routing: LaunchRouting | null, gas: bigint | null): bigint | null {
  if (!routesSui(routing)) return null;
  return gas !== null && gas > SUI_FEE_RESERVE_ATOMS ? gas : SUI_FEE_RESERVE_ATOMS;
}

/** Registration spends none of the launch's own SUI, so it reserves only gas. */
function stepOwnSui(step: (typeof LAUNCH_PUBLISH_STEPS)[number], draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null = null): bigint {
  return step === "register_currency" ? 0n : launchSpendSui(draft, rules, routing);
}

/**
 * Refuses a wallet-funded step whose own network fee would leave the steps
 * after it short. Without this a wallet holding just the launch's amounts
 * passes every check, pays for the publication, and is refused at
 * `create_launch` — a published coin that cannot launch, which is the whole
 * failure this route is meant to prevent.
 *
 * New coins keep the 2 SUI launch reserve or the node's higher budget.
 * A resumed launch reserves only the remaining steps at the current quote.
 * A routed `create_launch` whose quote spends SUI reserves that input too.
 */
function assertGasReserved(step: (typeof LAUNCH_PUBLISH_STEPS)[number], pinned: string, held: ReadonlyMap<string, bigint | null>, draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null = null): void {
  const balance = held.get(normalizeStructTag(SUI_COIN_TYPE)) ?? null;
  const budget = Transaction.from(pinned).getData().gasData.budget;
  if (balance === null || !budget) return;
  const gas = routedSuiReserve(routing, launchGasReserve(step, BigInt(budget))) ?? launchGasReserve(step, BigInt(budget));
  const launch = stepOwnSui(step, draft, rules, routing);
  if (balance >= launch + gas) return;
  // Its own outcome, because this one is the deliberate overestimate: an
  // operator can see how often it fires without reading it as the fee check.
  recordMetric("social.launch", { operation: "publish", outcome: "insufficient_gas_reserve" });
  throw fundingRefusal(balance, gas, launch);
}

/**
 * Our own reading of the one error the node's resolver raises, because it
 * covers both the creator's fault and the node's. `createNode()` is a
 * `SuiGrpcClient`, so building goes through its own resolver, which wraps
 * every simulate failure as `SimulationError` and sets `executionError` only
 * when the transaction itself would fail on chain
 * (`node_modules/@mysten/sui/dist/grpc/core.mjs:545-574`). The SDK leaves that
 * class's `name` unset, so the cause alone cannot tell these apart.
 *
 * Measured against mainnet on 2026-12-05: a wallet without the gas gives no
 * `executionError` and an `RpcError` cause of `INVALID_ARGUMENT`, "Unable to
 * perform gas selection due to insufficient SUI balance"; an unreachable node
 * gives no `executionError` and `UNAVAILABLE`.
 */
const GRPC_CALLER_FAULT = "INVALID_ARGUMENT";
/** The node's and the chain's wordings for "this wallet has not got the SUI". Ours, matched on the message because the SDK publishes no kind for it. */
const SHORT_OF_SUI = /insufficient sui balance|insufficientcoinbalance|insufficientgas/i;

function rpcStatusCode(error: SimulationError): string | null {
  const cause: unknown = error.cause;
  if (typeof cause !== "object" || cause === null) return null;
  const code = (cause as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/**
 * Why a creator-paid step could not be built, when it is the creator's to fix:
 * a wallet that cannot cover the gas is `insufficient_gas`, and a transaction
 * the chain would reject is `dry_run_failed`. Everything else is the node, not
 * the creator, so it is rethrown and still answers 503 with a `Retry-After` —
 * an outage must stay loud (docs/errors.md). No cause reaches the body.
 */
function walletBuildRefusal(error: unknown, gasRefusal: (budget: bigint | null) => SocialRouteError, creator: string): never {
  if (error instanceof SimulationError) {
    const detail = `${error.message} ${error.executionError?.message ?? ""}`;
    const shortOfSui = SHORT_OF_SUI.test(detail);
    // `executionError` means the node ran it and the chain refused it.
    if (error.executionError) throw shortOfSui ? gasRefusal(null) : new SocialRouteError("dry_run_failed");
    // It never ran: only the node refusing this request over the creator's own
    // balance is theirs to fix. A malformed transaction is our bug, and a
    // transport or server fault is the node's; both stay 503.
    if (shortOfSui && rpcStatusCode(error) === GRPC_CALLER_FAULT) {
      // Only accept the node's gas-selection budget for this signer; never echo RPC text.
      const quote = /for account (0x[0-9a-f]{1,64}) to satisfy required budget ([1-9]\d{0,19})\.?$/i.exec(error.message);
      throw gasRefusal(quote && normalizeSuiAddress(quote[1]!) === creator ? BigInt(quote[2]!) : null);
    }
  }
  throw error;
}

/**
 * Why a launch step could not be built, when it is the creator's to fix. The
 * launch's own amounts above are spent from the creating wallet's coins, as
 * the network fee now is, so a wallet that cannot cover one of them is the
 * creator's to fund, not an outage. The balance check before the step is what
 * normally reports this; this is the backstop for a wallet that empties
 * between the two. Only the creating wallet's own shortfall, in a coin this
 * launch spends, is theirs. Anything else, a refusal that names no coin
 * included, goes to `walletBuildRefusal` above, which answers the node's own
 * verdict on the creating wallet's gas and rethrows the rest — so an outage
 * still answers 503 with a `Retry-After`
 * ([errors](../../../../../../docs/errors.md#backend-convention)). No cause
 * reaches the body.
 */
function stepBuildRefusal(draft: LaunchDraft, rules: LaunchRules, creator: string, fee: "wallet" | "sponsored", error: unknown, gasRefusal: (budget: bigint | null) => SocialRouteError, routing: LaunchRouting | null = null): never {
  const short = shortOfOwnCoin(error);
  if (!short?.coinType || (short.owner !== null && normalizeSuiAddress(short.owner) !== creator)) walletBuildRefusal(error, gasRefusal, creator);
  const coinType = normalizeStructTag(short.coinType);
  const inCoin = launchOwnNeeds(draft, rules, routing).filter((candidate) => candidate.coinType === coinType && candidate.amount > 0n);
  // The smallest amount the wallet cannot cover, when the SDK said what it
  // holds: a wallet short of the creation fee alone is told to add SUI, not to
  // lower a first buy that would not be enough either way. Without a figure,
  // the last need in this coin is the one that includes the first buy, so a
  // creator who could lower it is told that rather than only to add funds.
  const { available } = short;
  const need = available === null ? inCoin.at(-1) : inCoin.find(({ amount }) => amount > available);
  // SUI with nothing of the launch's own left to blame is the network fee,
  // which the creator now pays and can only fund. That includes a wallet that
  // covers every amount the launch models: the transaction asked for more than
  // we know of, so there is nothing to tell the creator to lower.
  const code = need?.code ?? (coinType === normalizeStructTag(SUI_COIN_TYPE) ? "insufficient_gas" : null);
  if (!code) walletBuildRefusal(error, gasRefusal, creator);
  recordMetric("social.launch", { operation: "publish", outcome: code });
  if (need?.routed) throw routedShortfall(need, available);
  if (need?.code === "insufficient_gas") throw creationFundingRefusal(available, fee, draft, rules, routing);
  if (code === "insufficient_gas") throw gasRefusal(null);
  throw new SocialRouteError(code);
}

/**
 * Whether the draft's coin is known to exist without asking the chain: a coin
 * type was recorded, or a later step was planned, which only follows a coin
 * that landed. Cheap enough for every read.
 */
function coinRecorded(row: LaunchDraftRow): boolean {
  return row.coinType !== null || Boolean(row.publication?.steps.register_currency || row.publication?.steps.create_launch);
}

function firstStepForReopening(row: LaunchDraftRow) {
  const publication = row.publication;
  const saved = publication?.steps.publish_coin;
  if (!publication || publication.postQuantum || !saved || row.coinType !== null || row.publishedLaunchId !== null
    || publication.steps.register_currency || publication.steps.create_launch) return null;
  return { saved, creator: publication.creator };
}

/**
 * The Launch routes (contract in `contracts/launch.ts`): the signed-in
 * account's own drafts only, keyed by the account the kit resolved, every
 * answer `Cache-Control: private, no-store`. Issues are computed from the
 * deployed launchpad's rules on every answer, so the page and the chain agree.
 *
 * A publish step is built from the stored draft, never from the body: the
 * body names only the step, the creating wallet and the objects earlier
 * steps created. The first saved plan pins the recipient. The first buy
 * goes to the creating wallet even when another account receives the fees.
 */
export function createSocialLaunchRoutes(dependencies: SocialLaunchRoutesDependencies) {
  const { kit, database } = dependencies;
  const account = { auth: "account", account: "required", cache: "private" } as const;

  function read<Result>(context: Context, label: string, operation: (db: ReadableDatabase) => Promise<Result>): Promise<Result> {
    return database ? operation(database()) : context.transaction((social) => operation(social), { label });
  }

  async function rules(): Promise<LaunchRules> {
    try {
      return await dependencies.rules();
    } catch {
      recordMetric("social.launch", { operation: "rules", outcome: "unavailable" });
      throw new SocialRouteError("service_unavailable");
    }
  }

  /**
   * What a draft's launch pays Blast. A published coin keeps the price agreed
   * with it, none included, so a later change does not reach a launch already
   * begun. A post-quantum coin pays its own price instead.
   */
  async function launchFeeMist(publication: LaunchPublication | null): Promise<bigint> {
    if (publication) return BigInt(publication.postQuantum ? 0 : publication.launchFeeMist ?? 0);
    return dependencies.launchFee?.currentMist() ?? 0n;
  }

  /**
   * The fee a publish request pays: the one it names, which must be the one
   * owed. A page from before the fee names none: it starts a launch without
   * it, and is refused a launch begun with one, which it may never have shown.
   */
  async function agreedLaunchFee(publication: LaunchPublication | null, step: (typeof LAUNCH_PUBLISH_STEPS)[number], named: string | undefined): Promise<LaunchFee | null> {
    if (!publication && named === undefined) return null;
    const amountMist = await launchFeeMist(publication);
    if (step !== "register_currency" && BigInt(named ?? 0) !== amountMist) throw new SocialRouteError("price_changed", { extra: { launch_fee: amountMist.toString() } });
    if (amountMist === 0n) return null;
    // Bytes already saved still pay the agreed fee, so a server that lost its treasury must not call the launch free.
    if (!dependencies.launchFee) throw new SocialRouteError("publish_unavailable");
    return { treasury: dependencies.launchFee.treasury, amountMist };
  }

  /** Who a launch pays. A post-quantum fee not paid before is split: the worker keeps its costs, the treasury gets the rest. */
  function feesAtLaunch(postQuantum: PostQuantumPublication | undefined, launchFee: LaunchFee | null): Pick<LaunchStepInput, "postQuantum" | "launchFee"> {
    const share = BigInt(postQuantum?.handoff?.treasuryMist ?? 0);
    if (!postQuantum || !dependencies.launchFee || share === 0n) return { postQuantum, launchFee };
    return {
      postQuantum: { worker: postQuantum.worker, fee_mist: String(BigInt(postQuantum.fee_mist) - share) },
      launchFee: { treasury: dependencies.launchFee.treasury, amountMist: share },
    };
  }

  async function respond(context: Context, row: LaunchDraftRow, known?: LaunchRules): Promise<LaunchDraftResponse> {
    const current = known ?? await rules();
    const draft = storedDraftOf(row, current);
    const { searchParams } = new URL(context.request.url);
    const showsFee = searchParams.get(LAUNCH_FEE_CAPABILITY) === "1";
    const launchFee = showsFee || row.publication ? await launchFeeMist(row.publication) : 0n;
    return {
      draft_id: row.draftId,
      version: row.version,
      created_at_ms: row.createdAtMs,
      ...(searchParams.get(LAUNCH_DRAFT_GENERATION_CAPABILITY) === "1" ? { creation_stamp: row.creationStamp } : {}),
      ...(searchParams.get(LAUNCH_DRAFT_RECOVERY_CAPABILITY) === "1" && firstStepForReopening(row) ? { can_request_edit: true } : {}),
      ...(searchParams.get(LAUNCH_COIN_PUBLISHED_CAPABILITY) === "1" && coinRecorded(row) ? { coin_published: true as const } : {}),
      ...(searchParams.get(LAUNCH_POST_QUANTUM_CAPABILITY) === "1" && row.publication?.postQuantum
        ? { post_quantum: { worker: row.publication.postQuantum.worker, fee_mist: row.publication.postQuantum.fee_mist } }
        : {}),
      ...(showsFee ? { launch_fee: launchFee.toString() } : {}),
      ...(searchParams.get("prepay") === "1" && row.publication?.postQuantum
        ? { payment_state: row.publication.postQuantum.prepayment?.state ?? "legacy" } : {}),
      ...(searchParams.get(LAUNCH_PROGRESS_CAPABILITY) === "1" && row.publication && row.publishedLaunchId === null
        ? { launch_progress: launchProgress(row.publication) } : {}),
      ...(readsRecovery(context.request)
        ? { recovery: await read(context, "social.launch_recovery", (db) => readLaunchRecovery(db, context.account!.account_id, row.draftId)) }
        : {}),
      updated_at_ms: row.updatedAtMs,
      draft,
      logo_url: row.logoUrl,
      publishing: row.publication !== null,
      cover: publicCover(row.cover),
      published_launch_id: row.publishedLaunchId,
      issues: launchIssues(draft, { rules: current, logoUrl: row.logoUrl }),
      rules: withFee(launchRulesForClient(current, searchParams), launchFee),
    };
  }

  async function ownedDraft(context: Context, includeAbandoned = false): Promise<LaunchDraftRow> {
    const row = await read(context, "social.launch_read", (db) => readLaunchDraft(db, context.account!.account_id, draftIdOf(context.request), draftClient(context.request), includeAbandoned));
    if (!row) throw new SocialRouteError("not_found");
    return row;
  }

  /**
   * Whether the draft's coin exists on chain, which no reset may abandon: the
   * creator would lose the only page that can finish its launch. A first step
   * the node has confirmed counts even before the client recorded its coin.
   *
   * An unsubmitted sponsored first step is revoked here, as `editAfterFailure`
   * does, so it cannot land after the reset; one still pending after that is
   * on its way and may land, so it counts too. A pending wallet-fee step
   * cannot be revoked and stays resettable: refusing it would strand every
   * creator who never signed. The reset records its digest, so if they sign
   * those bytes later the sweep finds the coin and brings the draft back with
   * it (`adoptLandedPlan`, #596 box 4), to finish its launch.
   */
  async function coinOnChain(context: Context, row: LaunchDraftRow): Promise<boolean> {
    if (coinRecorded(row)) return true;
    const publication = row.publication;
    const first = publication?.steps.publish_coin;
    if (!publication || !first) return false;
    const accountKey = context.caller ? sponsorAccountKey(context.caller) : null;
    const status = await dependencies.publicationStatus(first, publication.creator, accountKey, publication.fee === "sponsored");
    return status === "confirmed" || (status === "pending" && publication.fee === "sponsored");
  }

  async function requireMediaVersion(context: Context, row: LaunchDraftRow, version: number): Promise<void> {
    if (row.coinType !== null || row.publication !== null) throw new SocialRouteError("draft_published");
    if (row.version !== version) throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, row) } });
  }

  function cleanMedia(context: Context) {
    return scheduleRetiredLaunchMedia(context, dependencies.logoStore(), dependencies.coverStore(), dependencies.reserveMediaCleanup);
  }

  async function coverChange(context: Context, accountId: string, draftId: string, change: LaunchCoverChange, version: number) {
    const changed = await context.transaction(async (social) => {
      const outcome = await setLaunchCover(social, accountId, draftId, change, draftClient(context.request), version);
      if (outcome.kind !== "changed" && change.kind === "upload") await retireRefusedLaunchMedia(social, draftId, "cover", change.cover.url);
      return outcome;
    }, { label: "social.launch_cover" });
    if (changed.kind === "changed") return changed;
    if (change.kind === "upload") await cleanMedia(context);
    if (changed.kind === "not_found") throw new SocialRouteError("not_found");
    if (changed.kind === "published") throw new SocialRouteError("draft_published");
    throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, changed.stored) } });
  }

  /** Name, ticker, line and tagline are public on-chain or on the page: none may hold a blocked term. */
  async function assertAllowedText(draft: LaunchDraft): Promise<void> {
    for (const [field, text] of [["name", draft.name], ["symbol", draft.symbol], ["description", draft.description], ["tagline", draft.tagline]] as const) {
      if (text.trim() && (await dependencies.findBlockedTerm(text)) !== null) throw new SocialRouteError("blocked_term", { extra: { field } });
    }
  }

  /**
   * Abandons a draft unless its coin is already on chain (`coinOnChain`). With
   * `version`, the statement keeps a draft saved past it, and the creator gets
   * that draft back as `draft_conflict`; without it, the current version goes.
   */
  async function abandonDraft(context: Context, draftId: string, stamp: string | undefined, version: number | undefined): Promise<void> {
    const readRow = () => read(context, "social.launch_read", (db) => readLaunchDraft(db, context.account!.account_id, draftId, draftClient(context.request)));
    const stored = await readRow();
    if (stored && await coinOnChain(context, stored)) throw new SocialRouteError("draft_published");
    const abandoned = await context.transaction((social) => abandonLaunchDraft(social, context.account!.account_id, draftId, stamp, draftClient(context.request), version), { label: "social.launch_abandon" });
    if (!abandoned && stored) {
      const after = await readRow();
      // The database kept a draft whose coin was recorded after the check above.
      if (after && coinRecorded(after)) throw new SocialRouteError("draft_published");
      // The database kept a draft saved since the version this client saw.
      if (after && version !== undefined && after.version !== version && (stamp === undefined || after.creationStamp === stamp)) {
        throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, after) } });
      }
    }
  }

  async function editAfterFailure(context: Context, version: number, creationStamp?: string): Promise<LaunchDraftResponse> {
    const row = await ownedDraft(context);
    if (creationStamp !== undefined && creationStamp !== row.creationStamp) throw new SocialRouteError("draft_conflict");
    if (!row.publication && row.publishedLaunchId === null) return respond(context, row);
    if (row.version !== version) throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, row) } });
    const first = firstStepForReopening(row);
    if (!first) throw new SocialRouteError("draft_published");
    const { saved, creator } = first;
    const accountKey = context.caller ? sponsorAccountKey(context.caller) : null;
    const status = await dependencies.publicationStatus(saved, creator, accountKey, true);
    if (status !== "failed") throw new SocialRouteError("draft_published");
    const reopened = await context.transaction(
      (social) => reopenLaunchDraft(social, context.account!.account_id, row.draftId, version, saved, row.creationStamp, LAUNCH_DRAFT_LIMIT, { creator, fee: row.publication!.fee }),
      { label: "social.launch_reopen" },
    );
    if (!reopened) throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, await ownedDraft(context)) } });
    return respond(context, reopened);
  }

  /**
   * A published coin's draft may still change the creator's own first buy, and
   * nothing else (owner ruling 2026-12-05): the rest is on chain. Answers the
   * new draft, or null when this save changes more than the first buy.
   *
   * A stored `create_launch` plan is built around the old amount, so it goes
   * with the change when it can (`creationSpent`), and the creator builds the
   * next one. The steps that stay are restamped to the new version by the same
   * statement, so the coin's own step still resumes.
   */
  async function changedFirstBuy(context: Context, stored: LaunchDraftRow, version: number, draft: LaunchDraft): Promise<LaunchDraftResponse | null> {
    const rulesNow = await rules();
    const current = storedDraftOf(stored, rulesNow);
    if (!stored.publication || stored.publishedLaunchId !== null) return null;
    if (stored.version !== version || draft.first_buy === current.first_buy) return null;
    if (!sameStoredDraft(stored, rulesNow, draft, { first_buy: draft.first_buy })) return null;
    // An earlier approval may have launched already: the draft is that launch, and there is nothing left to change.
    const launched = await resolveSupersededCreation(context, stored);
    if (launched) return respond(context, launched, rulesNow);
    // An amount the rules refuse is stored and answered with its issue, the
    // way every other save is; publishing is what refuses to build on it.
    const creation = stored.publication.steps.create_launch ?? null;
    const status = creation ? await creationSpent(context, stored, creation) : null;
    if (creation && !status) return null;
    const changed = await context.transaction(
      (social) => changeLaunchFirstBuy(social, context.account!.account_id, stored.draftId, version, draft.first_buy, creation, stored.creationStamp,
        status ? { status, firstBuy: current.first_buy } : undefined),
      { label: "social.launch_first_buy" },
    );
    if (!changed) throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, await ownedDraft(context)) } });
    recordMetric("social.launch", { operation: "save", outcome: "first_buy_changed" });
    return respond(context, changed, rulesNow);
  }

  async function respondToSaveConflict(context: Context, stored: LaunchDraftRow, version: number, draft: LaunchDraft, ordinarySave: boolean, creationStamp?: string): Promise<LaunchDraftResponse> {
    if (creationStamp !== undefined && creationStamp !== stored.creationStamp) {
      throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, stored) } });
    }
    // Equal text alone cannot confirm a reset receipt or an image change.
    if (ordinarySave && sameStoredDraft(stored, await rules(), draft)) return respond(context, stored);
    if (stored.coinType !== null || stored.publication !== null) {
      const rescued = ordinarySave ? await changedFirstBuy(context, stored, version, draft) : null;
      if (rescued) return rescued;
      if (stored.version === version || stored.publishedLaunchId !== null) throw new SocialRouteError("draft_published");
    }
    recordMetric("social.launch", { operation: "save", outcome: "conflict" });
    throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, stored) } });
  }

  /**
   * Whether a stored creation plan can be dropped with the amount it was built
   * around. The creator's own action, so an unsubmitted sponsored plan is
   * revoked here rather than waited out, the way `editAfterFailure` revokes the
   * first step.
   *
   * A plan the node reports failed is spent. A sponsored plan that is still
   * live is not: the sponsor may yet submit it. A wallet-fee plan cannot be
   * revoked at all — the creator holds bytes only they can send, and nothing
   * expires them — so refusing would hold them with no end date, and the guard
   * is the launchpad instead: `create_launch` consumes the coin's ticket, so
   * whichever transaction lands first is the only one that can.
   *
   * A draft with an X fee assignment or post-quantum publication needs the
   * creation digest for on-chain verification. Keep it until the node proves
   * the transaction cannot succeed.
   *
   * Answers how the spent plan stands, for its superseded record: `failed`
   * cannot land, `pending` (a wallet-fee plan) still may. Null when it is not
   * spent and must stay.
   */
  async function creationSpent(context: Context, stored: LaunchDraftRow, creation: LaunchStepPlan): Promise<"failed" | "pending" | null> {
    const accountKey = context.caller ? sponsorAccountKey(context.caller) : null;
    const publication = stored.publication!;
    const needsDigest = stored.creatorX !== null || publication.postQuantum !== undefined;
    const status = await dependencies.publicationStatus(creation, publication.creator, accountKey, !needsDigest);
    if (status === "failed") return "failed";
    return !needsDigest && status === "pending" && publication.fee === "wallet" ? "pending" : null;
  }

  /** Attaches one landed digest in a transaction of its own, which locks the draft before its history (`adoptLandedPlan`). */
  async function adoptLanded(context: Context, row: SupersededPlanRow, landed: LandedPlan): Promise<LaunchDraftRow | null> {
    const deployment = dependencies.deployment();
    const adoption = await context.transaction(
      (social) => adoptLandedPlan(social, row.digest, landed, deployment && deploymentIdentity(deployment)),
      { label: "social.launch_adopt" },
    );
    observeSuperseded(adoption.outcome, row);
    return adoption.row;
  }

  /** The draft's replaced creations that may be its launch. Normally there are none, and the node is not asked. */
  async function replacedCreations(context: Context, draftId: string): Promise<SupersededPlanRow[]> {
    if (!dependencies.readLandedPlan) return [];
    return read(context, "social.launch_superseded", (db) => readAdoptableCreations(db, context.account!.account_id, draftId));
  }

  /** The time one request may spend asking the node about replaced creations, the ticket included. */
  const supersededReadSignal = (context: Context): AbortSignal => AbortSignal.any([context.request.signal, AbortSignal.timeout(SUPERSEDED_READ_MS)]);

  /**
   * Reads replaced creations from the chain in bounded batches until `signal`
   * ends, `SUPERSEDED_READ_LIMIT` were asked for or `isLaunch` recognises the
   * one that launched the draft. Each batch is stamped as it is answered, so
   * the next request starts where this one stopped. One the node did not answer for is absent from the result, keeps
   * its place and is left for the sweep.
   */
  async function readReplacedCreations(context: Context, rows: readonly SupersededPlanRow[], signal: AbortSignal,
    isLaunch: (row: SupersededPlanRow, landed: LandedPlan) => boolean | Promise<boolean>): Promise<CreationReads> {
    const reads = new Map<string, LandedPlanRead>();
    for (let start = 0; start < Math.min(rows.length, SUPERSEDED_READ_LIMIT) && !signal.aborted; start += SUPERSEDED_READ_BATCH) {
      const batch = await Promise.all(rows.slice(start, start + SUPERSEDED_READ_BATCH).map(async (row) =>
        ({ row, read: await dependencies.readLandedPlan!(row, signal).catch(() => null) })));
      for (const { row, read } of batch) if (read) reads.set(row.digest, read);
      for (const { row, read } of batch) {
        if (read?.status === "landed" && await isLaunch(row, read.landed)) return reads;
      }
      const answered = batch.flatMap(({ row, read }) => (read ? [row.digest] : []));
      if (answered.length > 0) await context.transaction((social) => stampSupersededReads(social, answered), { label: "social.launch_superseded" });
    }
    return reads;
  }

  /**
   * Whether the node still shows the coin's launch ticket. A creation consumes
   * it, so while it exists none has landed. Anything the node cannot say is
   * false, and so is running out of time: not knowing is never proof that
   * nothing landed.
   */
  async function ticketHeld(publication: LaunchPublication, signal: AbortSignal): Promise<boolean> {
    const held = async () => {
      const { ticket } = await dependencies.publicationCoin(publication);
      if (!ticket || !dependencies.ownedObjectRefs) return false;
      const [object] = await dependencies.ownedObjectRefs([ticket.object_id], signal);
      return object != null && normalizeSuiAddress(object.object_id) === normalizeSuiAddress(ticket.object_id);
    };
    // `publicationCoin` takes no signal, so the wait ends here.
    const ended = new Promise<false>((resolve) => {
      if (signal.aborted) resolve(false);
      signal.addEventListener("abort", () => resolve(false), { once: true });
    });
    return Promise.race([held().catch(() => false), ended]);
  }

  /**
   * Whether an earlier approval already created this draft's launch, from
   * bytes a later plan replaced (#323 gap 2). Answers the draft recorded as
   * that launch, or null when none has landed: building another creation would
   * spend gas on a ticket that is gone.
   */
  async function resolveSupersededCreation(context: Context, stored: LaunchDraftRow): Promise<LaunchDraftRow | null> {
    const rows = await replacedCreations(context, stored.draftId);
    if (rows.length === 0 || !stored.publication) return null;
    const signal = supersededReadSignal(context);
    // A row already seen to land is read whatever this node says of the ticket.
    if (rows.every((row) => row.outcome === "open") && await ticketHeld(stored.publication, AbortSignal.any([signal, AbortSignal.timeout(TICKET_READ_MS)]))) return null;
    let launched: LaunchDraftRow | null = null;
    await readReplacedCreations(context, rows, signal, async (row, landed) => {
      const draft = await adoptLanded(context, row, landed);
      if (draft?.publishedLaunchId) launched = draft;
      return launched !== null;
    });
    return launched;
  }

  /** Refuses a publish whose draft an earlier approval already launched. A fresh browser asks for the coin first, so that step looks too. */
  async function assertNotLaunched(context: Context, row: LaunchDraftRow, step: (typeof LAUNCH_PUBLISH_STEPS)[number]): Promise<void> {
    if (step !== "create_launch" && (step !== "publish_coin" || row.coinType === null)) return;
    if (await resolveSupersededCreation(context, row)) throw new SocialRouteError("draft_published");
  }

  /**
   * A publish refused because the draft is already a launch names that launch
   * to a client that reads it (`LAUNCH_RECOVERY_CAPABILITY`), which records it
   * instead of signing again. Every other refusal is answered as it is.
   */
  function namingPublishedLaunch(publish: (context: Context) => Promise<Response>): (context: Context) => Promise<Response> {
    return (context) => publish(context).catch(async (error: unknown) => {
      if (!(error instanceof SocialRouteError) || error.code !== "draft_published" || !readsRecovery(context.request)) throw error;
      const launchId = await ownedDraft(context, true).then((row) => row.publishedLaunchId, () => null);
      throw launchId === null ? error : new SocialRouteError("draft_published", { extra: { ...error.extra, published_launch_id: launchId } });
    });
  }

  /**
   * The step this draft already holds, if it is still good: bytes the creator
   * can sign again instead of a second plan for the same step.
   *
   * A routed `create_launch` past its quotes' expiry is replaceable while it
   * is unsubmitted: a sponsored one's reservation is revoked here, the way
   * `creationSpent` revokes it, and only a revoked one is replaced. A
   * wallet-fee one cannot be revoked, so it follows `creationSpent`'s rule:
   * replaceable while pending unless the draft needs its digest, because
   * `create_launch` consumes the ticket and only one of the two can land.
   *
   * An unsubmitted plan that spends otherwise than this request reviewed
   * (`paysOtherwise`) is never handed back: it is replaced by the same rule,
   * or, when it cannot be, the request is refused with `plan_already_built`.
   * Once it landed, a request without quotes gets it, to record the launch.
   * A plan without quotes asked for without quotes behaves as it always has.
   *
   * A creation on a venue the draft has left (`venueLeft`, `launchableVenue`)
   * is replaced by the same rule, and also when the draft needs its digest:
   * while that venue is closed those bytes can only abort, so keeping them
   * would leave the coin unable to launch at all.
   */
  async function savedPlan(context: Context, row: LaunchDraftRow, creator: string, step: (typeof LAUNCH_PUBLISH_STEPS)[number], routing: LaunchRouting | null, venueLeft: boolean): Promise<Readonly<{ saved: LaunchPublishPlan | null; replaces: LaunchReplacement | null }>> {
    if (!row.publication) return { saved: null, replaces: null };
    if (row.publication.creator !== creator) throw new SocialRouteError("draft_published");
    const saved = row.publication.steps[step];
    if (!saved) return { saved: null, replaces: null };
    const accountKey = context.caller ? sponsorAccountKey(context.caller) : null;
    const routeExpired = saved.routeExpiresAtMs !== undefined && routeNow() >= saved.routeExpiresAtMs;
    const unrouted = paysOtherwise(saved, routing);
    const replaceable = routeExpired || unrouted || venueLeft;
    const sponsored = row.publication.fee === "sponsored";
    const status = await dependencies.publicationStatus(saved, creator, accountKey, replaceable && sponsored);
    if (status === "failed") return { saved: null, replaces: { digest: saved.digest, reason: "failed" } };
    const needsDigest = row.creatorX !== null || row.publication.postQuantum !== undefined;
    const replacement = status === "pending" && !sponsored ? unsignedReplacement({ venueLeft, unrouted, routeExpired, needsDigest }) : null;
    if (replacement) {
      recordMetric("social.launch", { operation: "publish", outcome: replacement.outcome });
      return { saved: null, replaces: { digest: saved.digest, reason: replacement.reason } };
    }
    if (unrouted && (routing || status === "pending")) throw planAlreadyBuilt(saved, routing);
    return { saved: saved.plan, replaces: null };
  }

  /** The clock quotes are read against: the trade routes' own when injected. */
  function routeNow(): number {
    return (dependencies.routedPayment?.now ?? Date.now)();
  }

  /**
   * Refuses a step when the creating wallet cannot cover what the launch
   * spends, naming the coin that is short. Checked at `publish_coin`, so a
   * creator never pays to publish a coin they cannot launch, and again at
   * `create_launch`, the step that spends it. `register_currency` spends only
   * its own gas, so it weighs nothing else: a coin already published can
   * always be registered, even after the wallet has moved its other funds.
   *
   * One balance read per coin per committed step, the discipline the commit
   * and curve-buy routes use. A balance that cannot be read never blocks a
   * launch — the build's own refusal still classifies it. Answers what was
   * read, so `assertGasReserved` weighs the step's own gas against the same
   * balance without reading it again.
   *
   * A routed leg is weighed in its quote's input coin and amount, read from
   * the trade chain, which must answer: a swap is never built on a balance
   * nobody read. Its refusal keeps the leg's code, names the coin and gives
   * both figures. A quote that swaps SUI never takes the wallet below
   * `SUI_FEE_RESERVE_ATOMS`, even when Blast pays the gas (owner rule); a
   * wallet-paid step's own gas is weighed against it once it is priced
   * (`assertGasReserved`).
   */
  async function assertLaunchAffordable(context: Context, draft: LaunchDraft, rules: LaunchRules, creator: string, fee: "wallet" | "sponsored", step: LaunchPublishStep["kind"], routing: LaunchRouting | null = null): Promise<ReadonlyMap<string, bigint | null>> {
    const read = dependencies.ownedBalance;
    const strict = routedCoins(routing);
    if (!read && strict.size === 0) return new Map();
    const needs = step === "register_currency" ? [] : launchOwnNeeds(draft, rules, routing).filter(({ amount }) => amount > 0n);
    // SUI is read for a creator-paid step whatever the launch's own amounts
    // are, because the network fee is SUI and `assertGasReserved` weighs the
    // step's own budget against this balance. With no creation fee — the rule
    // on mainnet today — that is the only reason to read it.
    const coins = [...new Set([...needs.map(({ coinType }) => coinType), ...(fee === "wallet" ? [normalizeStructTag(SUI_COIN_TYPE)] : [])])];
    const held = await launchBalances(context, creator, coins, strict);
    const balance = held.get(normalizeStructTag(SUI_COIN_TYPE)) ?? null;
    const startingGas = fee === "wallet" && step === "publish_coin" ? launchGasReserve(step, 0n) : 0n;
    const launch = launchSpendSui(draft, rules, routing);
    if (startingGas > 0n && balance !== null && balance < startingGas + launchDirectCreationFee(draft, rules, routing)) {
      throw fundingRefusal(balance, startingGas, launch);
    }
    const short = needs.find(({ coinType, amount }) => (held.get(coinType) ?? amount) < amount);
    if (short) throw shortfallRefusal(short, held.get(short.coinType)!, fee, draft, rules, routing);
    if (startingGas > 0n && balance !== null && balance < launch + startingGas) throw fundingRefusal(balance, startingGas, launch);
    const reserve = step === "register_currency" ? null : routedSuiReserve(routing, null);
    if (reserve !== null && balance !== null && balance < launch + reserve) {
      recordMetric("social.launch", { operation: "publish", outcome: "insufficient_sui_reserve" });
      throw fundingRefusal(balance, reserve, launch);
    }
    return held;
  }

  /**
   * One read per coin: a routed leg's input from the trade chain, which must
   * answer, and every other coin through `ownedBalance`, null when unknown.
   */
  async function launchBalances(context: Context, creator: string, coins: readonly string[], strict: ReadonlySet<string>): Promise<ReadonlyMap<string, bigint | null>> {
    const read = dependencies.ownedBalance;
    const chain = strict.size > 0 ? dependencies.routedPayment!.chain() : null;
    const balanceOf = (coinType: string): Promise<bigint | null> => chain && strict.has(coinType)
      ? chain.balance(creator, coinType, context.request.signal).catch(() => {
        throw new SocialRouteError("service_unavailable");
      })
      : read ? read(creator, coinType, context.request.signal).catch(() => null) : Promise.resolve(null);
    return new Map(await Promise.all(coins.map(async (coinType) => [coinType, await balanceOf(coinType)] as const)));
  }

  /** Refuses a step this deployment cannot build: a venue or fee tier it does not admit, or launching switched off. */
  async function assertDeployable(deployment: BlastDeployment, draft: LaunchDraft, rules: LaunchRules): Promise<void> {
    const tier = launchVenueTiers(rules, draft.venue, draft.quote_type).find(([, fee]) => fee === draft.pool_fee);
    const route = deployment.routes.find((candidate) => candidate.venue === draft.venue);
    if (!tier || !route?.tiers.some(({ tickSpacing, feeRate }) => tickSpacing === tier[0] && feeRate === String(tier[1]))) {
      throw new SocialRouteError("publish_unavailable", { extra: { reasons: ["venue_not_admitted"] } });
    }
    if (!(await dependencies.canPublish(deployment, draft.venue))) {
      throw new SocialRouteError("publish_unavailable", { extra: { reasons: ["launch_config"] } });
    }
  }

  /**
   * The plan the draft already holds for this step, when the creator can still
   * use it: built for this deployment it was built against.
   *
   * What the launch costs is weighed where a plan is built, never where a
   * stored one is handed back. Handing bytes back commits the creator to
   * nothing they have not already agreed to, and a plan that never executed
   * is refused by Sui, which costs them gas they can recover from. Refusing
   * to hand them back is permanent: a plan that reads as unsent may in fact
   * have landed — a node that has pruned its history answers `notFound` for a
   * transaction that did execute (`reconcile.ts`) — so a wallet short of the
   * amounts now would never see the bytes for the coin it has already paid
   * for. A recoverable loss over a stranded launch (owner ruling 2026-12-05).
   */
  function reusablePlan(retained: Awaited<ReturnType<typeof savedPlan>>, deployment: BlastDeployment, fingerprint: string): LaunchPublishPlan | null {
    if (!retained.saved) return null;
    if (retained.saved.deployment_fingerprint !== fingerprint ||
      retained.saved.core_original_package_id !== deployment.packages.core.originalPackageId ||
      retained.saved.launchpad_original_package_id !== deployment.packages.launchpad.originalPackageId) {
      throw new SocialRouteError("publish_unavailable", { extra: { reasons: ["launchpad_not_deployed"] } });
    }
    return retained.saved;
  }

  /**
   * Whether the draft holds these exact bytes for this step, as the row reads
   * after a store that threw. A draft that is gone holds nothing; any other
   * row that cannot be read counts as holding it, because an unspent
   * reservation costs the day's budget until it expires while bytes whose
   * reservation was dropped cost the creator the launch.
   */
  async function stepPersisted(context: Context, proposed: LaunchStepPlan, step: (typeof LAUNCH_PUBLISH_STEPS)[number]): Promise<boolean> {
    return ownedDraft(context, true).then(
      (row) => row.publication?.steps[step]?.digest === proposed.digest,
      (error: unknown) => !(error instanceof SocialRouteError && error.code === "not_found"));
  }

  /**
   * Stores a built step and answers the plan the draft holds, which is this one
   * unless another request stored the step first.
   *
   * A plan that never becomes the draft's — one the version check rejects, one
   * that lost that race — gives its sponsor reservation back here, rather than
   * holding the day's budget until it expires. A store that threw is the one
   * case where that is not known from the error: a connection lost after the
   * commit reads the same as a rollback, so the row is read back first and
   * only a step it does not hold is released. A release that fails is counted
   * and nothing more: what the creator gets is the refusal, or the plan that
   * won, not this.
   */
  async function storeStep(context: Context, store: () => Promise<LaunchStepPlan>, proposed: LaunchStepPlan, step: (typeof LAUNCH_PUBLISH_STEPS)[number], creator: string, fee: "wallet" | "sponsored"): Promise<LaunchStepPlan> {
    const release = async (): Promise<void> => {
      if (fee !== "sponsored") return;
      const accountKey = context.caller ? sponsorAccountKey(context.caller) : null;
      await dependencies.publicationStatus(proposed, creator, accountKey, true).catch(() => {
        recordMetric("social.launch", { operation: "publish", outcome: "reservation_held" });
      });
    };
    const persisted = await store().catch(async (error: unknown) => {
      if (fee === "sponsored" && !(await stepPersisted(context, proposed, step))) await release();
      throw error;
    });
    if (persisted.digest !== proposed.digest) await release();
    return persisted;
  }

  /** What a step takes is made by the one before it, which the creator's wallet has only just seen land. */
  async function stepBeforeShown(context: Context, publication: LaunchPublication | null, step: (typeof LAUNCH_PUBLISH_STEPS)[number]): Promise<void> {
    if (step === "publish_coin" || !publication) return;
    const { publish_coin: published, register_currency: registered } = publication.steps;
    const before = step === "create_launch" ? registered ?? published : published;
    if (before) await dependencies.stepShown(before.digest, context.request.signal);
  }

  /**
   * The coin a step is built on. `register_currency` must name the published
   * references exactly. `create_launch` must name the published ticket and
   * sealed cap; with `ownedObjectRefs` it is built on their live references,
   * owned by the creator, because a `create_launch` that executed and
   * aborted (a routed swap's minimum, say) still bumped both versions, and
   * the published references could never build again.
   */
  async function verifiedCoin(context: Context, row: LaunchDraftRow, step: (typeof LAUNCH_PUBLISH_STEPS)[number], value: unknown, creator: string): Promise<LaunchPublishCoin | null> {
    if (step === "publish_coin") {
      if (value !== undefined) throw new SocialRouteError("invalid_request");
      if (row.coinType !== null) throw new SocialRouteError("draft_published", { extra: { coin_type: row.coinType } });
      await assertAllowedText(storedDraftOf(row, await rules()));
      return null;
    }
    if (!row.publication) throw new SocialRouteError("draft_incomplete");
    const coin = coinOf(value, step);
    const published = await dependencies.publicationCoin(row.publication);
    const sameId = (expected: typeof published.ticket, supplied: typeof coin.ticket) =>
      expected !== undefined && supplied !== undefined && expected.object_id === supplied.object_id;
    const sameRef = (expected: typeof published.ticket, supplied: typeof coin.ticket) =>
      sameId(expected, supplied) && expected!.version === supplied!.version && expected!.digest === supplied!.digest;
    const live = step === "create_launch" && dependencies.ownedObjectRefs !== undefined;
    const sameCreation = live ? sameId : sameRef;
    if (storedCoinType(published.coin_type) !== storedCoinType(coin.coin_type) ||
      (step === "register_currency" && (!("version" in published.currency) || !("version" in coin.currency) || !sameRef(published.currency, coin.currency))) ||
      (step === "create_launch" && (!sameCreation(published.ticket, coin.ticket) || !sameCreation(published.sealed_treasury_cap, coin.sealed_treasury_cap)))) {
      throw new SocialRouteError("invalid_request");
    }
    const built = live ? await liveCreationRefs(context, coin, creator) : coin;
    const recorded = await context.transaction((social) => recordLaunchCoin(social, context.account!.account_id, row.draftId, storedCoinType(coin.coin_type)), { label: "social.launch_coin" });
    if (recorded === "not_found") throw new SocialRouteError("not_found");
    if (recorded === "conflict") throw new SocialRouteError("draft_published", { extra: { coin_type: row.coinType } });
    return built;
  }

  /**
   * The ticket and sealed cap as the node holds them now, each owned by the
   * creator. One that is gone or held elsewhere is refused (`not_owned`): a
   * launch that consumed the ticket has nothing left to build.
   */
  async function liveCreationRefs(context: Context, coin: LaunchPublishCoin, creator: string): Promise<LaunchPublishCoin> {
    const ids = [coin.ticket!.object_id, coin.sealed_treasury_cap!.object_id];
    const refs = await dependencies.ownedObjectRefs!(ids, context.request.signal).catch(() => {
      throw new SocialRouteError("service_unavailable");
    });
    const [ticket, sealed] = ids.map((objectId, index) => {
      const ref = refs[index];
      if (!ref || normalizeSuiAddress(ref.object_id) !== normalizeSuiAddress(objectId) || normalizeSuiAddress(ref.owner) !== creator) {
        throw new SocialRouteError("invalid_request", { extra: { field: "coin", reason: "not_owned" } });
      }
      return { object_id: objectId, version: ref.version, digest: ref.digest };
    });
    return { ...coin, ticket, sealed_treasury_cap: sealed };
  }

  async function verifyStandardLaunch(coinType: string, publication: LaunchPublication, launchId: string): Promise<void> {
    const memeType = await dependencies.launchMemeType(launchId).catch(() => {
      throw new SocialRouteError("service_unavailable");
    });
    const publishedCoin = await dependencies.publicationCoin(publication);
    if (!memeType || storedCoinType(publishedCoin.coin_type) !== coinType || storedCoinType(memeType) !== coinType) {
      throw new SocialRouteError("not_found");
    }
  }

  async function publicationRecipient(
    context: Context, row: LaunchDraftRow, draft: LaunchDraft, creator: string,
  ): Promise<{ selection: MemeBytecodeInput["creatorRecipient"]; creatorX: LaunchCreatorX | null }> {
    if (row.creatorX) return { creatorX: row.creatorX, selection: { kind: "account", accountCommitment: row.creatorX.commitment } };
    const recipient = launchCreatorFeeRecipient(draft);
    if (recipient.kind === "publishing_wallet") return { creatorX: null, selection: { kind: "address", address: creator } };
    if (recipient.kind === "address") return { creatorX: null, selection: recipient };
    if (recipient.kind === "account") {
      const accountCommitment = await dependencies.commitment(context, context.account!.account_id);
      return { creatorX: null, selection: { kind: "account", accountCommitment } };
    }
    if (recipient.kind !== "x") throw new SocialRouteError("draft_incomplete");
    if (!(await dependencies.canAssignCreatorX(context.request.signal))) throw new SocialRouteError("creator_x_unavailable");
    const subject = await dependencies.resolveCreatorX(recipient.handle, context.request.signal);
    if (subject === null) throw new SocialRouteError("creator_x_not_found");
    const creatorX: LaunchCreatorX = { subject, commitment: randomBytes(ACCOUNT_COMMITMENT_BYTES) };
    return { creatorX, selection: { kind: "account", accountCommitment: creatorX.commitment } };
  }

  /** Why a step's build failed, when the creator can fix it (`stepBuildRefusal`), weighed against the balances already read. */
  function buildRefusal(step: (typeof LAUNCH_PUBLISH_STEPS)[number], fee: "wallet" | "sponsored", creator: string, draft: LaunchDraft, rules: LaunchRules, held: ReadonlyMap<string, bigint | null>, routing: LaunchRouting | null) {
    return (error: unknown): never => stepBuildRefusal(draft, rules, creator, fee, error, (budget) =>
      fundingRefusal(held.get(normalizeStructTag(SUI_COIN_TYPE)) ?? null, budget === null && step !== "publish_coin" ? null : launchGasReserve(step, budget ?? 0n), stepOwnSui(step, draft, rules, routing)), routing);
  }

  /**
   * Opens a step's sealed quotes for the account's Blast wallet
   * (`openLaunchRouting`). A post-quantum draft keeps its worker's payment
   * path, so it takes none. Nor does a wallet-paid launch whose
   * `create_launch` the draft must keep the digest of (an X fee recipient):
   * an expired routed plan of it could never be replaced, so the creator
   * would hold bytes whose quotes no longer pay. Sponsored, it may route:
   * its reservation can be revoked.
   */
  async function launchRouting(context: Context, ids: LaunchPaymentQuoteIds | null, row: LaunchDraftRow, creator: string, draft: LaunchDraft, rules: LaunchRules, fee: "wallet" | "sponsored"): Promise<LaunchRouting | null> {
    if (!ids) return null;
    const routed = dependencies.routedPayment;
    if (!routed) throw new SocialRouteError("service_unavailable");
    const field = ids.firstBuy !== null ? "first_buy_quote_id" : "fee_quote_id";
    if (row.publication?.postQuantum) throw new SocialRouteError("invalid_request", { extra: { field, reason: "post_quantum" } });
    if (fee === "wallet" && (row.creatorX !== null || launchCreatorFeeRecipient(draft).kind === "x")) {
      throw new SocialRouteError("invalid_request", { extra: { field, reason: "wallet_fee_needs_digest" } });
    }
    const blastWallet = context.caller ? await routed.blastWallet(context.caller) : null;
    return openLaunchRouting({
      ids, key: routed.quoteKey(), router: routed.router(), now: routeNow(),
      accountId: context.account!.account_id, creator, blastWallet, draft, rules,
    });
  }

  /**
   * Dry-runs a routed `create_launch` whole before it is pinned or sponsored
   * (`assertRoutedLaunchRuns`); a build the creator can fix is answered as
   * any step's build is. A step without quotes is not run here.
   */
  async function assertRoutedRuns(context: Context, transaction: Transaction, creator: string, routing: LaunchRouting | null, refusal: (error: unknown) => never): Promise<void> {
    if (!routing) return;
    await assertRoutedLaunchRuns(dependencies.routedPayment!.chain(), transaction, routing, creator, context.request.signal).catch((error: unknown) => {
      if (error instanceof SocialRouteError) throw error;
      return refusal(error);
    });
  }

  /**
   * A step's quotes and the plan it already holds. Quotes are opened before
   * a saved plan is answered, so a routed request is never handed bytes that
   * ignore them (`savedPlan`). Only `create_launch` swaps (`buildRouting`);
   * `publish_coin` weighs the wallet in what the quotes spend (`routing`).
   */
  async function stepRouting(context: Context, input: Readonly<{
    row: LaunchDraftRow; creator: string; step: (typeof LAUNCH_PUBLISH_STEPS)[number]; fee: "wallet" | "sponsored";
    draft: LaunchDraft; rules: LaunchRules; quotes: LaunchPaymentQuoteIds | null; issueCount: number;
  }>) {
    if (input.quotes && input.issueCount > 0) throw new SocialRouteError("draft_incomplete", { extra: { issue_count: input.issueCount } });
    const routing = await launchRouting(context, input.quotes, input.row, input.creator, input.draft, input.rules, input.fee);
    const buildRouting = input.step === "create_launch" ? routing : null;
    const venueLeft = input.step === "create_launch" && hasLeftVenue(input.row, input.rules);
    const retained = await savedPlan(context, input.row, input.creator, input.step, buildRouting, venueLeft);
    return { routing, buildRouting, retained, venueLeft };
  }

  /**
   * The last check before a routed plan is stored: its quotes are still
   * current. A sponsored plan refused here gives its reservation back.
   */
  async function assertPlanCurrent(context: Context, routing: LaunchRouting | null, proposed: LaunchStepPlan, creator: string, fee: "wallet" | "sponsored"): Promise<void> {
    if (!routing) return;
    try {
      assertRoutingCurrent(routing, routeNow());
    } catch (error) {
      if (fee === "sponsored") {
        await dependencies.publicationStatus(proposed, creator, context.caller ? sponsorAccountKey(context.caller) : null, true).catch(() => {
          recordMetric("social.launch", { operation: "publish", outcome: "reservation_held" });
        });
      }
      throw error;
    }
  }

  /**
   * Pins a wallet-paid step or sponsors one. `routing` is what the launch
   * spends, for the refusals; `buildRouting` is set only when the step swaps
   * (`create_launch`), and caps the sponsor's reservation at its quotes'
   * expiry plus `ROUTED_SPONSOR_GRACE_MS`.
   */
  async function executablePlan(context: Context, transaction: Transaction, step: (typeof LAUNCH_PUBLISH_STEPS)[number], fee: "wallet" | "sponsored", creator: string, draft: LaunchDraft, rules: LaunchRules, held: ReadonlyMap<string, bigint | null>, routing: LaunchRouting | null = null, buildRouting: LaunchRouting | null = null): Promise<Readonly<{ step: LaunchPublishStep; digest: string }>> {
    const refusal = buildRefusal(step, fee, creator, draft, rules, held, routing);
    if (fee === "wallet") {
      const pinned = await dependencies.preparePublication(transaction).catch(refusal);
      assertGasReserved(step, pinned.transaction, held, draft, rules, routing);
      return { step: { kind: step, transaction: pinned.transaction }, digest: pinned.digest };
    }
    // A Privy account and an outside wallet's session alike (owner ruling 2026-11-20).
    if (!context.caller) throw new SocialRouteError("unauthorized");
    if (!dependencies.sponsorCreation) throw new SocialRouteError("service_unavailable");
    if (buildRouting) assertRoutingCurrent(buildRouting, routeNow());
    const validBeforeMs = buildRouting ? routingExpiresAtMs(buildRouting) + ROUTED_SPONSOR_GRACE_MS : undefined;
    const sponsorship = await dependencies.sponsorCreation({ caller: context.caller, sender: creator, transaction, ip: context.client.rateKey, signal: context.request.signal, ...(validBeforeMs === undefined ? {} : { validBeforeMs }) }).catch((error: unknown) => {
      if (error instanceof PresaleRouteError) {
        if (error.code === "budget_exceeded" || error.code === "rate_limited") {
          throw new SocialRouteError("rate_limited", { extra: error.extra, retryAfterSeconds: error.retryAfterSeconds ?? undefined });
        }
        // A refused simulation is the transaction's own answer, not an outage: keep its reason instead of flattening it to 503.
        if (error.code === "dry_run_failed") throw new SocialRouteError("dry_run_failed", { extra: error.extra });
      }
      return refusal(error);
    });
    const bytes = fromBase64(sponsorship.transaction_bytes);
    return { step: { kind: step, transaction: await Transaction.from(bytes).toJSON(), sponsorship }, digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
  }

  type WorkerPublicationInput = Readonly<{
    row: LaunchDraftRow;
    draft: LaunchDraft;
    current: LaunchRules;
    deployment: BlastDeployment;
    creator: string;
    terms: LaunchPostQuantumTerms;
    prepay: boolean;
  }>;

  async function saveWorkerPublication(context: Context, input: WorkerPublicationInput, worker: Readonly<{
    publisher: PostQuantumPublisher;
    template: MemeTemplate;
    replaces: LaunchReplacement | null;
  }>): Promise<LaunchStepPlan> {
    const { row, draft, current, deployment, creator, terms } = input;
    const issues = launchIssues(draft, { rules: current, logoUrl: row.logoUrl });
    if (issues.length > 0) throw new SocialRouteError("draft_incomplete", { extra: { issue_count: issues.length } });
    await assertAllowedText(draft);
    await assertLaunchAffordable(context, draft, withFee(current, terms.fee_mist), creator, "wallet", "create_launch");
    const recipient = await publicationRecipient(context, row, draft, creator);
    const tx = await launchStepTransaction({
      step: "publish_coin", deployment, draft, rules: current, logoUrl: row.logoUrl!, creator: terms.worker,
      creatorRecipient: recipient.selection, template: worker.template, coin: null, sponsored: false,
    });
    const executable = await worker.publisher.prepare(tx, context.request.signal);
    const prepayment = input.prepay && !row.publication ? {
      state: "waiting" as const,
      payment: await dependencies.preparePublication(paymentTransaction(creator, terms.worker, terms.fee_mist)),
    } : undefined;
    const plan: LaunchPublishPlan = {
      draft_id: row.draftId, version: row.version, deployment_fingerprint: deploymentFingerprint(deployment),
      launchpad_original_package_id: launchpadDeployment(deployment).originalPackageId,
      core_original_package_id: deployment.packages.core.originalPackageId,
      steps: [{ kind: "publish_coin", transaction: executable.transaction }],
    };
    return context.transaction((social) =>
      saveLaunchPublication(social, context.account!.account_id, row.draftId, row.version, creator, "wallet", "publish_coin",
        { digest: executable.digest, plan }, worker.replaces, recipient.creatorX, { postQuantum: { ...terms, prepayment } }),
    { label: "social.launch_post_quantum_publish" });
  }

  /** The worker and price a request names must be the draft's own, or the current ones while it has none. */
  async function assertWorkerTerms(publication: LaunchPublication | null, named: LaunchPostQuantumTerms): Promise<void> {
    const offered = dependencies.postQuantumPublisher?.terms;
    const agreed = publication?.postQuantum ?? (offered && (await dependencies.postQuantumTerms?.(offered) ?? offered));
    if (!agreed || named.worker !== agreed.worker) throw new SocialRouteError("publish_unavailable");
    if (named.fee_mist !== agreed.fee_mist) {
      throw new SocialRouteError("price_changed", { extra: { post_quantum: { worker: agreed.worker, fee_mist: agreed.fee_mist } } });
    }
  }

  async function publishPostQuantum(context: Context, input: WorkerPublicationInput) {
    const { row, deployment, creator, terms } = input;
    const publisher = dependencies.postQuantumPublisher;
    const template = dependencies.template;
    if (row.publication && (row.publication.creator !== creator || !row.publication.postQuantum)) throw new SocialRouteError("draft_published");
    await assertWorkerTerms(row.publication, terms);
    const fingerprint = deploymentFingerprint(deployment);
    const prior = row.publication?.steps.publish_coin;
    const delivered = row.publication?.postQuantum?.delivery;
    const compatibleDelivery = delivered && row.publication?.postQuantum?.prepayment?.state === "paid" &&
      prior?.plan.launchpad_original_package_id === deployment.packages.launchpad.originalPackageId &&
      prior.plan.core_original_package_id === deployment.packages.core.originalPackageId;
    if (prior && prior.plan.deployment_fingerprint !== fingerprint && !compatibleDelivery) throw new SocialRouteError("publish_unavailable");
    if (delivered) return launchPostQuantumDeliverySchema.parse(delivered);
    if (!publisher || terms.worker !== publisher.terms.worker) {
      const handoff = row.publication?.postQuantum?.handoff;
      if (!prior || !handoff || !row.publication) throw new SocialRouteError("publish_unavailable");
      const coin = await dependencies.publicationCoin(row.publication);
      const delivery = launchPostQuantumDeliverySchema.parse({ launchpad_original_package_id: launchpadDeployment(deployment).originalPackageId, coin });
      return context.transaction((social) => saveWorkerDelivery(social, {
        accountId: context.account!.account_id, draftId: row.draftId, publicationDigest: prior.digest, handoffDigest: handoff.digest, delivery,
      }), { label: "social.launch_post_quantum_delivery" });
    }
    if (!template) throw new SocialRouteError("publish_unavailable");
    if (row.publication?.postQuantum?.prepayment || (!row.publication && input.prepay)) {
      return prepaidPublication(context, input, publisher, template);
    }
    if (!row.publication && dependencies.requirePrepayment) throw new SocialRouteError("publish_unavailable");
    return legacyPublication(context, input, publisher, template);
  }

  async function prepaidPublication(context: Context, input: WorkerPublicationInput, publisher: PostQuantumPublisher, template: MemeTemplate) {
    const { row, deployment, creator, terms } = input;
    const signal = context.request.signal;
    const fingerprint = deploymentFingerprint(deployment);
    if (!input.prepay) throw new SocialRouteError("publish_unavailable");
    if (!row.publication) await saveWorkerPublication(context, input, { publisher, template, replaces: null });
    const stored = row.publication ?? (await ownedDraft(context)).publication;
    const charge = stored?.postQuantum?.prepayment;
    const pinned = stored?.steps.publish_coin;
    if (!stored || !charge || !pinned || stored.creator !== creator || pinned.plan.version !== row.version ||
        pinned.plan.deployment_fingerprint !== fingerprint) throw new SocialRouteError("draft_conflict");
    const draft = { draftId: row.draftId, accountId: context.account!.account_id, publication: stored };
    const result = await settlePrepayment(context, draft, publisher, signal);
    if ("refunded" in result) return result;
    if ("unpaid" in result) {
      const paymentPlan: LaunchStepPlan = { digest: charge.payment.digest, plan: { ...pinned.plan,
        steps: [{ kind: "publish_coin", transaction: charge.payment.transaction }] } };
      const status = await dependencies.publicationStatus(paymentPlan, creator, null);
      if (status === "confirmed") throw new SocialRouteError("service_unavailable");
      const expired = status === "pending" && await publisher.expiredWithoutExecution(charge.payment, signal);
      if (row.publication) await context.transaction(social => checkPostQuantumAllowance(social, draft.accountId),
        { label: "social.launch_prepayment_allowance" });
      const proposed = status === "failed" || expired
        ? await dependencies.preparePublication(paymentTransaction(creator, terms.worker, terms.fee_mist))
        : charge.payment;
      const payment = proposed !== charge.payment || await publisher.expiredWithoutExecution({
        digest: pinned.digest, transaction: pinned.plan.steps[0].transaction,
      }, signal) ? (await renewPayment(context, draft, proposed, publisher, signal)).payment : proposed;
      return { payment, draft_id: row.draftId, version: row.version, worker: terms.worker, fee_mist: terms.fee_mist };
    }
    const publication = readWorkerPublication({ deployment, fingerprint, terms, published: result.published });
    return deliverPostQuantum(context, signal, draft, { publisher, publication, published: result.published, creator, digest: pinned.digest });
  }

  async function legacyPublication(context: Context, input: WorkerPublicationInput, publisher: PostQuantumPublisher, template: MemeTemplate) {
    const { row, deployment, creator, terms } = input;
    const prior = row.publication?.steps.publish_coin;
    const signal = context.request.signal;
    const fingerprint = deploymentFingerprint(deployment);
    const priorResult = prior ? await publisher.read(prior.digest, signal) : null;
    const priorExpired = prior && priorResult === null && await publisher.expiredWithoutExecution({
      digest: prior.digest, transaction: prior.plan.steps[0].transaction,
    }, signal);
    const saved = !prior || priorResult?.$kind === "FailedTransaction" || priorExpired
      ? await saveWorkerPublication(context, input, { publisher, template, replaces: prior ? { digest: prior.digest, reason: "failed" } : null })
      : prior;
    if (saved.plan.deployment_fingerprint !== fingerprint) throw new SocialRouteError("publish_unavailable");

    const published = priorResult?.$kind === "Transaction" ? priorResult.Transaction :
      await publisher.execute({ digest: saved.digest, transaction: saved.plan.steps[0].transaction }, signal);
    const publication = readWorkerPublication({ deployment, fingerprint, terms, published });
    const stored = (await ownedDraft(context)).publication;
    if (!stored) throw new SocialRouteError("draft_conflict");
    return deliverPostQuantum(context, signal, { accountId: context.account!.account_id, draftId: row.draftId, publication: stored },
      { publisher, publication, published, creator, digest: saved.digest });
  }

  return Object.freeze({
    list: Object.freeze({
      GET: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFTS_ROUTE, bucket: "social_read" }, async (context) => {
        const drafts = await timed("social.launch", () => read(context, "social.launch_list", (db) => listLaunchDrafts(db, context.account!.account_id, LAUNCH_DRAFT_LIMIT, draftClient(context.request))), { operation: "list" }, { sampleRate: 0.1 });
        if (!readsRecovery(context.request)) return context.json({ drafts } satisfies LaunchDraftList);
        const recovered = await read(context, "social.launch_recovered", (db) => readRecoveredDrafts(db, context.account!.account_id));
        return context.json({ drafts, recovered } satisfies LaunchDraftList);
      }),
    }),

    draft: Object.freeze({
      GET: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_READ_ROUTE, bucket: "social_read" }, async (context) => {
        const body = await timed("social.launch", async () => respond(context, await ownedDraft(context)), { operation: "read" }, { sampleRate: 0.1 });
        return context.json(body);
      }),

      PUT: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_SAVE_ROUTE, bucket: "social_create" }, async (context) => {
        const draftId = draftIdOf(context.request);
        const body = await readJson(context.request, LAUNCH_DRAFT_BODY_LIMIT_BYTES);
        if (body.abandon === true) {
          const abandon = socialInput(launchDraftAbandonRequestSchema, body);
          await abandonDraft(context, draftId, abandon.creation_stamp, abandon.version);
          return context.json({ abandoned: true as const });
        }
        if (body.edit_after_failure === true) {
          exactKeys(body, ["version", "edit_after_failure"], ["creation_stamp"]);
          return context.json(await editAfterFailure(context, versionOf(body.version), socialInput(launchCreationStampSchema.optional(), body.creation_stamp)));
        }
        exactKeys(body, ["version", "draft"], ["show_images", "reset_receipt", "after_reset", "creation_stamp"]);
        const version = versionOf(body.version);
        const draft = draftOf(body.draft);
        const showImages = body.show_images === undefined ? undefined : socialInput(launchShowImagesSchema, body.show_images);
        const resetReceipt = socialInput(z.uuid().optional(), body.reset_receipt);
        const afterReset = socialInput(z.uuid().optional(), body.after_reset);
        const creationStamp = socialInput(launchCreationStampSchema.optional(), body.creation_stamp);
        if (version === 0 ? (showImages || creationStamp) : ((showImages || resetReceipt || afterReset) && !creationStamp)) {
          throw new SocialRouteError("invalid_request");
        }
        const client = draftClient(context.request);
        if (client.hiddenQuotes.includes(draft.quote_type.toLowerCase())) throw new SocialRouteError("invalid_request");
        if (draft.creator_fee_recipient !== undefined && !client.recipient) throw new SocialRouteError("invalid_request");
        const accountId = context.account!.account_id;
        const answer = await timed("social.launch", async () => {
          const outcome = await context.transaction(
            (social) => saveLaunchDraft(social, { accountId, draftId, version, draft, limit: LAUNCH_DRAFT_LIMIT, client, showImages, resetReceipt, afterReset, creationStamp }),
            { label: "social.launch_save" },
          );
          if (outcome.kind === "not_found") throw new SocialRouteError("not_found");
          if (outcome.kind === "conflict") return {
            status: 200,
            body: await respondToSaveConflict(context, outcome.stored, version, draft, !(showImages || resetReceipt || afterReset), creationStamp),
          };
          if (showImages) await cleanMedia(context);
          return { status: version === 0 && !afterReset ? 201 : 200, body: await respond(context, outcome.row) };
        }, { operation: version === 0 ? "create" : "save" });
        return context.json(answer.body, answer.status);
      }),

      DELETE: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_DELETE_ROUTE, bucket: "social_create" }, async (context) => {
        const draftId = draftIdOf(context.request);
        const deleted = await timed("social.launch", () => context.transaction((social) => deleteLaunchDraft(social, context.account!.account_id, draftId, draftClient(context.request)), { label: "social.launch_delete" }), { operation: "delete" });
        if (deleted) await cleanMedia(context);
        return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store", "X-Request-ID": context.requestId } });
      }),
    }),

    logo: Object.freeze({
      PUT: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_LOGO_ROUTE, bucket: "social_create_logo" }, async (context) => {
        const draftId = draftIdOf(context.request);
        const existing = await ownedDraft(context);
        const version = mediaVersionOf(context.request) ?? existing.version;
        await requireMediaVersion(context, existing, version);
        const store = dependencies.logoStore();
        if (!store) throw new SocialRouteError("logo_upload_unavailable");
        const declared = context.request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? null;
        const bytes = await readSocialBody(context.request, CREATE_LOGO_IMAGE.maxBytes);
        const accountId = context.account!.account_id;
        const row = await timed("social.launch", async () => {
          const sanitized = await sanitizeSquareImage(bytes, declared, CREATE_LOGO_IMAGE);
          if (!sanitized.ok) throw new SocialRouteError("invalid_logo", { extra: { reason: sanitized.reason } });
          const folder = draftLogoFolder(draftId);
          const prefix = draftImageKeyPrefix(folder, sanitized.bytes, sanitized.motion);
          const current = existing.logoUrl ?? existing.detachedLogoUrl;
          const reused = current?.split("/").at(-1)?.startsWith(prefix.slice(folder.length + 1)) === true;
          const url = reused ? current : await storeSquareImage(store, folder, sanitized, newDraftImageKey(prefix),
            (poster) => context.transaction((social) => retireRefusedLaunchMedia(social, draftId, "logo", poster),
              { label: "social.launch_partial_logo" }));
          if (!url) throw new SocialRouteError("logo_upload_unavailable");
          return context.transaction(async (social) => {
            const changed = await setLaunchLogo(social, {
              accountId, draftId, url, version, client: draftClient(context.request),
              source: reused ? "reuse" : "upload", creationStamp: existing.creationStamp,
            });
            if (!changed && !reused) await retireRefusedLaunchMedia(social, draftId, "logo", url);
            return changed;
          }, { label: "social.launch_logo" });
        }, { operation: "logo" });
        await cleanMedia(context);
        if (!row) {
          const stored = await ownedDraft(context);
          await requireMediaVersion(context, stored, version);
          throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, stored) } });
        }
        return context.json(await respond(context, row));
      }),
    }),

    cover: Object.freeze({
      POST: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_COVER_ROUTE, bucket: "social_create_logo" }, async (context) => {
        const draftId = draftIdOf(context.request);
        const existing = await ownedDraft(context);
        const version = mediaVersionOf(context.request) ?? existing.version;
        await requireMediaVersion(context, existing, version);
        const store = dependencies.coverStore();
        if (!store) throw new SocialRouteError("cover_upload_unavailable");
        const upload = await readCoverUpload(context.request);
        const accountId = context.account!.account_id;
        const changed = await timed("social.launch", async () => {
          const sanitized = await sanitizeSquareImage(upload.bytes, upload.declared, SALE_COVER_IMAGE);
          if (!sanitized.ok) throw new SocialRouteError("invalid_cover", { extra: { reason: sanitized.reason } });
          const folder = launchDraftCoverFolder(draftId);
          const prefix = draftImageKeyPrefix(folder, sanitized.bytes);
          const current = existing.cover;
          if (current?.key.startsWith(prefix)) {
            return coverChange(context, accountId, draftId, {
              kind: "reuse", cover: { ...current, source: sanitized.source }, creationStamp: existing.creationStamp,
            }, version);
          }
          const cover = await storeCover(store, folder, sanitized, newDraftImageKey(prefix));
          if (!cover) throw new SocialRouteError("cover_upload_unavailable");
          return coverChange(context, accountId, draftId, { kind: "upload", cover, creationStamp: existing.creationStamp }, version);
        }, { operation: "cover" });
        await cleanMedia(context);
        return context.json(await respond(context, changed.row));
      }),
      DELETE: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_COVER_DELETE_ROUTE, bucket: "social_create_logo" }, async (context) => {
        const draftId = draftIdOf(context.request);
        const version = mediaVersionOf(context.request) ?? (await ownedDraft(context)).version;
        const changed = await timed("social.launch", () => coverChange(context, context.account!.account_id, draftId, { kind: "remove" }, version), { operation: "cover_delete" });
        await cleanMedia(context);
        return context.json(await respond(context, changed.row));
      }),
    }),

    published: Object.freeze({
      POST: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_PUBLISHED_ROUTE, bucket: "social_create" }, async (context) => {
        const row = await ownedDraft(context, true);
        const body = await readJson(context.request, 1_024);
        exactKeys(body, ["launch_id"]);
        const launchId = socialInput(z.string().regex(SUI_OBJECT_ID_PATTERN), body.launch_id);
        if (row.publishedLaunchId === launchId) {
          await cleanMedia(context);
          return context.json(await respond(context, row));
        }
        if (row.publishedLaunchId !== null) throw new SocialRouteError("draft_published");
        if (row.coinType === null || row.publication === null) throw new SocialRouteError("draft_incomplete", { extra: { issue_count: 1 } });
        const saved = row.publication.steps.create_launch;
        if (row.creatorX || row.publication.postQuantum) {
          const verified = saved && await dependencies.readPublishedLaunch(saved, context.request.signal);
          if (!verified || verified.launchId !== launchId || storedCoinType(verified.memeType) !== row.coinType) {
            throw new SocialRouteError("not_found");
          }
        } else {
          await verifyStandardLaunch(row.coinType, row.publication, launchId);
        }
        const accountId = context.account!.account_id;
        const reads = await readReplacedCreations(context, await replacedCreations(context, row.draftId), supersededReadSignal(context), (_row, landed) => landed.launch_id === launchId);
        const outcome = await timed("social.launch", () => context.transaction((social) => recordLaunchPublished(social, accountId, row.draftId, launchId, saved?.digest, reads), { label: "social.launch_published" }), { operation: "published" });
        if (outcome.kind === "not_found") throw new SocialRouteError("not_found");
        if (outcome.kind === "conflict") throw new SocialRouteError("draft_published");
        await cleanMedia(context);
        return context.json(await respond(context, outcome.row));
      }),
    }),

    publish: Object.freeze({
      POST: kit.route({ ...account, name: SOCIAL_LAUNCH_DRAFT_PUBLISH_ROUTE, bucket: "social_create" }, namingPublishedLaunch(async (context) => {
        const row = await ownedDraft(context);
        if (row.publishedLaunchId !== null) throw new SocialRouteError("draft_published");
        const body = await readJson(context.request, LAUNCH_PUBLISH_BODY_LIMIT_BYTES);
        exactKeys(body, ["version", "step", "creator"], ["coin", "fee", "launch_fee", "post_quantum", "prepay", ...LAUNCH_PUBLISH_QUOTE_FIELDS]);
        const publish = publishRequestOf(body);
        if (versionOf(body.version) !== row.version) throw new SocialRouteError("draft_conflict", { extra: { draft: await respond(context, row) } });
        const deployment = dependencies.deployment();
        if (!deployment || !dependencies.template) throw new SocialRouteError("publish_unavailable", { extra: { reasons: [deployment ? "template_unavailable" : "launchpad_not_deployed"] } });
        const accountId = context.account!.account_id;
        const creator = normalizeSuiAddress(socialInput(z.string().regex(/^0x[0-9a-fA-F]{64}$/), body.creator));
        if (!(await dependencies.wallets(accountId)).map((wallet) => normalizeSuiAddress(wallet)).includes(creator)) throw new SocialRouteError("invalid_request", { extra: { field: "creator" } });
        const current = await rules();
        const draft = storedDraftOf(row, current);
        await assertDeployable(deployment, draft, current);
        if (publish.step === "post_quantum") {
          return context.json(await publishPostQuantum(context, { row, draft, current, deployment, creator, terms: publish.terms, prepay: publish.prepay }));
        }
        const { step, fee: requestedFee, quotes } = publish;
        if (step === "publish_coin" && row.publication?.postQuantum) throw new SocialRouteError("draft_published");
        const postQuantum = feeAtLaunch(row.publication);
        const launchFee = await agreedLaunchFee(row.publication, step, publish.launchFee);
        const fundingRules = withFee(current, postQuantum?.fee_mist ?? launchFee?.amountMist ?? 0n);
        const fingerprint = deploymentFingerprint(deployment);
        const fee = row.publication?.creator === creator ? row.publication.fee : requestedFee;
        const issues = launchIssues(draft, { rules: current, logoUrl: row.logoUrl });
        await assertNotLaunched(context, row, step);
        const { routing, buildRouting, retained, venueLeft } = await stepRouting(context, { row, creator, step, fee, draft, rules: postQuantum ? current : fundingRules, quotes, issueCount: issues.length });
        const reusable = reusablePlan(retained, deployment, fingerprint);
        if (reusable) return context.json(reusable);
        if (issues.length > 0) throw new SocialRouteError("draft_incomplete", { extra: { issue_count: issues.length } });
        const held = await assertLaunchAffordable(context, draft, fundingRules, creator, fee, step, routing);
        await stepBeforeShown(context, row.publication, step);
        const coin = await verifiedCoin(context, row, step, body.coin, creator);
        const recipient = step === "publish_coin" ? await publicationRecipient(context, row, draft, creator) : null;
        const { template } = dependencies;
        const build = async () => {
          const transaction = await launchStepTransaction({ step, deployment, draft, rules: current, logoUrl: row.logoUrl!, creator,
            creatorRecipient: recipient?.selection ?? null, template, coin, sponsored: fee === "sponsored", ...feesAtLaunch(postQuantum, launchFee), routing: buildRouting });
          await assertRoutedRuns(context, transaction, creator, buildRouting, buildRefusal(step, fee, creator, draft, fundingRules, held, routing));
          return executablePlan(context, transaction, step, fee, creator, draft, fundingRules, held, routing, buildRouting);
        };
        const executable = await (step === "publish_coin" ? build() : buildAfterStep({ flow: "launch", step, signal: context.request.signal }, build));
        const plan: LaunchPublishPlan = { draft_id: row.draftId, version: row.version,
          deployment_fingerprint: fingerprint,
          launchpad_original_package_id: launchpadDeployment(deployment).originalPackageId,
          core_original_package_id: deployment.packages.core.originalPackageId, steps: [executable.step] };
        const proposed = stepPlan(executable.digest, plan, buildRouting);
        await assertPlanCurrent(context, buildRouting, proposed, creator, fee);
        const persisted = await storeStep(context, () => context.transaction(async (social) => {
          const stored = await saveLaunchPublication(social, accountId, row.draftId, row.version, creator, fee, step, proposed, retained.replaces, recipient?.creatorX ?? null, launchFee ? { launchFeeMist: launchFee.amountMist.toString() } : {});
          // The draft keeps the venue its creation was built on, whatever reopens before that lands.
          if (venueLeft && stored.digest === proposed.digest) await setLaunchPool(social, accountId, row.draftId, draft);
          return stored;
        }, { label: "social.launch_publication" }), proposed, step, creator, fee);
        assertStoredPlan(persisted, fingerprint, buildRouting);
        return context.json(persisted.plan);
      })),
    }),
  });
}

export type SocialLaunchRoutes = ReturnType<typeof createSocialLaunchRoutes>;
