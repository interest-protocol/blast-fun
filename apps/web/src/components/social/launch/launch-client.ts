import { z } from "@blast/core/lib/zod.ts";
import {
  LAUNCH_DRAFT_GENERATION_CAPABILITY,
  LAUNCH_DRAFT_RECOVERY_CAPABILITY,
  LAUNCH_COIN_PUBLISHED_CAPABILITY,
  LAUNCH_CATALOG_QUOTES_CAPABILITY,
  LAUNCH_FEE_CAPABILITY,
  LAUNCH_PROGRESS_CAPABILITY,
  LAUNCH_POST_QUANTUM_CAPABILITY,
  LAUNCH_RECIPIENT_CAPABILITY,
  LAUNCH_RECOVERY_CAPABILITY,
  launchPostQuantumDeliverySchema,
  SOCIAL_LAUNCH_DRAFTS_PATH,
  launchDraftAbandonedSchema,
  launchDraftListSchema,
  launchDraftResponseSchema,
  launchPublishResponseSchema,
  socialLaunchDraftCoverPath,
  socialLaunchDraftLogoPath,
  socialLaunchDraftPath,
  socialLaunchDraftPublishedPath,
  socialLaunchDraftPublishPath,
  type LaunchDraftList,
  type LaunchDraftResponse,
  type LaunchPublishCoin,
  type LaunchPublishPlan,
  type LaunchPublishQuoteField,
  type LaunchPostQuantumTerms,
  type LaunchPublishStepKind,
  type LaunchShowImages,
} from "@blast/core/web/contracts/launch.ts";
import type { LaunchDraft } from "@blast/core/modules/social/launch/model.ts";

import { call, type CreateApiOptions, type CreateApiResult } from "../create/create-client";

/**
 * The Launch page's calls (contract in `contracts/launch.ts`), with the
 * viewer's credentials and never cached, through Create's client: a refusal
 * keeps its published code and fields (`error.draft` of a conflict,
 * `error.reasons` of an unavailable publish, `error.coin_type` of a coin the
 * draft already published).
 */
export type LaunchApiOptions = CreateApiOptions;
export type LaunchApiResult<Body> = CreateApiResult<Body>;

/**
 * This client renders a creator-fee recipient, so the server shows and saves drafts that have one.
 * It also reads `recovery` and `recovered`, and records a `draft_published` that names its launch.
 */
const draftCapabilities = { [LAUNCH_RECIPIENT_CAPABILITY]: "1", [LAUNCH_CATALOG_QUOTES_CAPABILITY]: "1", [LAUNCH_RECOVERY_CAPABILITY]: "1" };
const draftPath = (path: string) => `${path}?${new URLSearchParams(draftCapabilities)}`;

function generationPath(path: string, version?: number): string {
  const query = new URLSearchParams({ ...draftCapabilities, [LAUNCH_DRAFT_GENERATION_CAPABILITY]: "1", [LAUNCH_DRAFT_RECOVERY_CAPABILITY]: "1", [LAUNCH_COIN_PUBLISHED_CAPABILITY]: "1", [LAUNCH_POST_QUANTUM_CAPABILITY]: "1", [LAUNCH_FEE_CAPABILITY]: "1", prepay: "1" });
  if (version !== undefined) query.set("version", String(version));
  return `${path}?${query}`;
}

export function fetchLaunchDrafts(options: LaunchApiOptions): Promise<LaunchApiResult<LaunchDraftList>> {
  return call(options, draftPath(SOCIAL_LAUNCH_DRAFTS_PATH), { method: "GET" }, launchDraftListSchema);
}

export function abandonLaunchDraft(options: LaunchApiOptions, draftId: string, creationStamp?: string, version?: number) {
  return call(options, draftPath(socialLaunchDraftPath(draftId)), {
    method: "PUT", json: { abandon: true, ...(creationStamp ? { creation_stamp: creationStamp } : {}), ...(version ? { version } : {}) },
  }, launchDraftAbandonedSchema);
}

export function fetchLaunchDraft(options: LaunchApiOptions, draftId: string): Promise<LaunchApiResult<LaunchDraftResponse>> {
  const path = generationPath(socialLaunchDraftPath(draftId));
  return call(options, `${path}&${LAUNCH_PROGRESS_CAPABILITY}=1`, { method: "GET" }, launchDraftResponseSchema);
}

type DraftSaveOptions = Readonly<{ show_images?: LaunchShowImages; reset_receipt?: string; after_reset?: string; creation_stamp?: string }>;

export function saveLaunchDraft(options: LaunchApiOptions, draftId: string, version: number, draft: LaunchDraft, change: DraftSaveOptions): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, generationPath(socialLaunchDraftPath(draftId)), {
    method: "PUT", json: { version, draft, ...change },
  }, launchDraftResponseSchema);
}

export function reopenLaunchDraft(options: LaunchApiOptions, draftId: string, version: number, creationStamp?: string): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, generationPath(socialLaunchDraftPath(draftId)), {
    method: "PUT", json: { version, edit_after_failure: true, ...(creationStamp ? { creation_stamp: creationStamp } : {}) },
  }, launchDraftResponseSchema);
}

export function uploadLaunchLogo(options: LaunchApiOptions, draftId: string, version: number, file: Blob): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, generationPath(socialLaunchDraftLogoPath(draftId), version), { method: "PUT", raw: file }, launchDraftResponseSchema);
}

export function uploadLaunchCover(options: LaunchApiOptions, draftId: string, version: number, file: File): Promise<LaunchApiResult<LaunchDraftResponse>> {
  const form = new FormData();
  form.set("cover", file, file.name || "cover");
  return call(options, generationPath(socialLaunchDraftCoverPath(draftId), version), { method: "POST", form }, launchDraftResponseSchema);
}

export function removeLaunchCover(options: LaunchApiOptions, draftId: string, version: number): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, generationPath(socialLaunchDraftCoverPath(draftId), version), { method: "DELETE" }, launchDraftResponseSchema);
}

/**
 * One step of the publish plan, after the preceding transaction confirmed. `quotes` are the sealed
 * trade quote ids that pay the fee or first buy from another coin (`publish_coin` weighs the wallet
 * in them; `create_launch` swaps them); only those two steps take them. `launch_fee` agrees to the
 * price the page showed, and is left out for a server that quoted none.
 */
export function requestLaunchStep(
  options: LaunchApiOptions,
  draftId: string,
  version: number,
  creator: string,
  step: LaunchPublishStepKind,
  coin: LaunchPublishCoin | null,
  fee: "sponsored" | "wallet",
  payment: Partial<Record<LaunchPublishQuoteField | "launch_fee", string>> = {},
): Promise<LaunchApiResult<LaunchPublishPlan>> {
  if (step === "register_currency" && Object.keys(payment).length > 0) throw new RangeError("register_currency takes no payment");
  return call(options, draftPath(socialLaunchDraftPublishPath(draftId)), { method: "POST", json: { version, step, creator, fee, ...(coin ? { coin } : {}), ...payment } }, launchPublishResponseSchema);
}

const workerResponse = z.union([
  launchPostQuantumDeliverySchema,
  z.strictObject({ refunded: z.literal(true) }),
  z.strictObject({
    draft_id: z.string().uuid(), version: z.number().int().positive(),
    worker: z.string(), fee_mist: z.string(),
    payment: z.strictObject({ transaction: z.string().min(1), digest: z.string().min(1) }),
  }),
]);

export function requestPostQuantumPublication(
  options: LaunchApiOptions,
  draftId: string,
  version: number,
  creator: string,
  { worker, fee_mist }: LaunchPostQuantumTerms,
) {
  // The price as the server quoted it can carry newer fields, which its own request contract refuses.
  return call(options, generationPath(socialLaunchDraftPublishPath(draftId)), {
    method: "POST", json: { version, creator, step: "post_quantum", post_quantum: { worker, fee_mist }, prepay: true },
  }, workerResponse);
}

/** Records the launch the draft became, after its creation confirmed. */
export function recordLaunchPublished(options: LaunchApiOptions, draftId: string, launchId: string): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, generationPath(socialLaunchDraftPublishedPath(draftId)), { method: "POST", json: { launch_id: launchId } }, launchDraftResponseSchema);
}
