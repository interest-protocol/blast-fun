import { z } from "zod";
import {
  LAUNCH_DRAFT_RESUME_PARAMETER,
  LAUNCH_RECIPIENT_CAPABILITY,
  SOCIAL_LAUNCH_DRAFTS_PATH,
  launchDraftListSchema,
  launchDraftResponseSchema,
  launchDraftResumeSchema,
  launchPublishResponseSchema,
  socialLaunchDraftCoverPath,
  socialLaunchDraftLogoPath,
  socialLaunchDraftPath,
  socialLaunchDraftPublishedPath,
  socialLaunchDraftPublishPath,
  type LaunchDraftResponse,
  type LaunchPublishCoin,
  type LaunchPublishPlan,
  type LaunchPublishStepKind,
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

const recipientPath = (path: string) => `${path}?${LAUNCH_RECIPIENT_CAPABILITY}=1`;

const resumeContract = z.union([launchDraftResumeSchema, launchDraftListSchema]);

/** The newest unpublished draft to resume, or null for a fresh form. */
export async function fetchLatestLaunchDraft(options: LaunchApiOptions): Promise<LaunchApiResult<LaunchDraftResponse | null>> {
  const result = await call(options, `${recipientPath(SOCIAL_LAUNCH_DRAFTS_PATH)}&${LAUNCH_DRAFT_RESUME_PARAMETER}=true`, { method: "GET" }, resumeContract);
  if (result.status !== "ok") return result;
  if ("draft" in result.body) return { ...result, body: result.body.draft };

  // A previous web deployment still returns the draft list.
  const id = result.body.drafts[0]?.draft_id;
  return id ? fetchLaunchDraft(options, id) : { ...result, body: null };
}

export function fetchLaunchDraft(options: LaunchApiOptions, draftId: string): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, recipientPath(socialLaunchDraftPath(draftId)), { method: "GET" }, launchDraftResponseSchema);
}

export function saveLaunchDraft(options: LaunchApiOptions, draftId: string, version: number, draft: LaunchDraft): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, recipientPath(socialLaunchDraftPath(draftId)), { method: "PUT", json: { version, draft } }, launchDraftResponseSchema);
}

export function reopenLaunchDraft(options: LaunchApiOptions, draftId: string, version: number): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, recipientPath(socialLaunchDraftPath(draftId)), { method: "PUT", json: { version, edit_after_failure: true } }, launchDraftResponseSchema);
}

export function uploadLaunchLogo(options: LaunchApiOptions, draftId: string, file: Blob): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, recipientPath(socialLaunchDraftLogoPath(draftId)), { method: "PUT", raw: file }, launchDraftResponseSchema);
}

export function uploadLaunchCover(options: LaunchApiOptions, draftId: string, file: File): Promise<LaunchApiResult<LaunchDraftResponse>> {
  const form = new FormData();
  form.set("cover", file, file.name || "cover");
  return call(options, recipientPath(socialLaunchDraftCoverPath(draftId)), { method: "POST", form }, launchDraftResponseSchema);
}

export function removeLaunchCover(options: LaunchApiOptions, draftId: string): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, recipientPath(socialLaunchDraftCoverPath(draftId)), { method: "DELETE" }, launchDraftResponseSchema);
}

/** One step of the publish plan, after the preceding transaction confirmed. */
export function requestLaunchStep(
  options: LaunchApiOptions,
  draftId: string,
  version: number,
  creator: string,
  step: LaunchPublishStepKind,
  coin: LaunchPublishCoin | null,
  fee: "sponsored" | "wallet",
): Promise<LaunchApiResult<LaunchPublishPlan>> {
  return call(options, recipientPath(socialLaunchDraftPublishPath(draftId)), { method: "POST", json: { version, step, creator, fee, ...(coin ? { coin } : {}) } }, launchPublishResponseSchema);
}

/** Records the launch the draft became, after its creation confirmed. */
export function recordLaunchPublished(options: LaunchApiOptions, draftId: string, launchId: string): Promise<LaunchApiResult<LaunchDraftResponse>> {
  return call(options, recipientPath(socialLaunchDraftPublishedPath(draftId)), { method: "POST", json: { launch_id: launchId } }, launchDraftResponseSchema);
}
