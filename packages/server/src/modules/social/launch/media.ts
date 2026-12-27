import { randomBytes } from "node:crypto";

import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { reserveAfterResponse, type AfterResponseReservation } from "@blast/server/lib/request-work.ts";
import type { LaunchAssetRemover } from "@blast/server/modules/launch-assets/store.ts";
import { CREATE_LOGO_FOLDER } from "@blast/server/modules/social/create/logo.ts";
import { imageFingerprint } from "@blast/server/modules/social/square-image.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";

/**
 * A 128-bit content fingerprint followed by a fresh 128-bit suffix fits the
 * existing hex key format. Compare the fingerprint only with the object the
 * draft already references. Reusing an unattached key would race deletion.
 */
export function draftImageKeyPrefix(folder: string, bytes: Buffer, motion?: Buffer): string {
  return `${folder}/${imageFingerprint(bytes, motion).slice(0, 32)}`;
}

/** Every upload gets its own key, so removing a replaced picture never removes a later upload of the same one. */
export function newDraftImageKey(prefix: string): string {
  return `${prefix}${randomBytes(16).toString("hex")}.webp`;
}

export type ReserveMediaCleanup = () => AfterResponseReservation | null;

// Best-effort deletion must not take sponsorship's after-response capacity.
export const reserveLaunchMediaCleanup: ReserveMediaCleanup = () => reserveAfterResponse("launch-media");

export const draftLogoFolder = (draftId: string): string => `${CREATE_LOGO_FOLDER}/${draftId}`;
// Create uses a shared deterministic cover namespace that must not be retired.
export const launchDraftCoverFolder = (draftId: string): string => `launch-draft-covers/${draftId}`;

async function removeLaunchMediaObject(store: LaunchAssetRemover | null, url: string, operation: "cover_remove" | "logo_remove"): Promise<boolean> {
  try {
    if (!store) throw new Error("no store");
    await store.remove(url);
    return true;
  } catch {
    recordMetric("social.launch", { operation, outcome: "failed" });
    return false;
  }
}

const TABLE = "social_launch_retired_media";
type RetiredMedia = Readonly<{ draft_id: string; url: string; kind: "logo" | "cover" }>;

/** A fresh object with a definite CAS refusal never reached a draft row. */
export async function retireRefusedLaunchMedia(
  social: ModuleTransaction<"social">, draftId: string, kind: RetiredMedia["kind"], url: string,
): Promise<void> {
  await social.write(TABLE, `INSERT INTO ${TABLE} (draft_id, kind, url) VALUES ($1, $2, $3) ON CONFLICT (url) DO NOTHING`,
    [draftId, kind, url]);
}

/** Pages already open or cached show a live coin's replaced banner a while longer; a later drain removes it. */
const REPLACED_COVER_KEPT = "INTERVAL '1 hour'";

export async function retireReplacedLaunchCover(social: ModuleTransaction<"social">, draftId: string, url: string): Promise<void> {
  await social.write(TABLE, `INSERT INTO ${TABLE} (draft_id, kind, url, retry_after)
    VALUES ($1, 'cover', $2, clock_timestamp() + ${REPLACED_COVER_KEPT}) ON CONFLICT (url) DO NOTHING`, [draftId, url]);
}

/** Drain a bounded batch after the response to a media write or publication. */
export async function scheduleRetiredLaunchMedia(
  context: Pick<SocialRequestContext, "transaction">,
  logoStore: LaunchAssetRemover | null,
  coverStore: LaunchAssetRemover | null,
  reserve?: ReserveMediaCleanup,
): Promise<void> {
  if (!logoStore && !coverStore) return;
  const cleanup = () => drainRetiredLaunchMedia(context, logoStore, coverStore);
  if (reserve) reserve()?.attach(cleanup);
  else await cleanup();
}

// Draft-owned keys can only attach to the draft ID in their path. Verify the
// live reference, not the journal's assertion. Compare paths even if the
// journal URL uses a different host. Finalized rows can't Undo detached media.
const LEASE_SQL = `UPDATE ${TABLE} AS media
  SET retry_after = clock_timestamp() + INTERVAL '1 minute' FROM (
    SELECT candidate.url FROM ${TABLE} AS candidate
    WHERE candidate.retry_after <= statement_timestamp()
      AND (CASE candidate.kind WHEN 'logo' THEN $1::boolean ELSE $2::boolean END)
      AND NOT EXISTS (
        SELECT FROM social_launch_drafts AS draft WHERE draft.draft_id = candidate.draft_id
          AND substring(candidate.url FROM '^https://[^/]+(/[^?#]+)') IN (
            substring(draft.logo_url FROM '^https://[^/]+(/[^?#]+)'),
            '/' || draft.cover_key,
            CASE WHEN draft.published_launch_id IS NULL THEN substring(draft.reset_media->>'logo_url' FROM '^https://[^/]+(/[^?#]+)') END,
            CASE WHEN draft.published_launch_id IS NULL THEN '/' || (draft.reset_media->>'cover_key') END
          )
      )
    ORDER BY candidate.retry_after, candidate.url LIMIT 4 FOR UPDATE OF candidate SKIP LOCKED
  ) AS ready WHERE media.url = ready.url RETURNING media.draft_id, media.url, media.kind`;

const MOTION_POSTER = /^[0-9a-f]{64}\.poster\.webp$/;
const DRAFT_MEDIA_FILE = /^[0-9a-f]{64}\.webp$/;

/** Lease and finish separately so a Blob failure never loses the journal. */
export async function drainRetiredLaunchMedia(
  context: Pick<SocialRequestContext, "transaction">,
  logoStore: LaunchAssetRemover | null,
  coverStore: LaunchAssetRemover | null,
): Promise<void> {
  const batch = await context.transaction((social) => social.write<RetiredMedia>(TABLE, LEASE_SQL,
    [logoStore !== null, coverStore !== null]), { label: "social.launch_media_retirement_lease" });
  const removed = await Promise.all(batch.rows.map(async ({ draft_id, url, kind }) => {
    const store = kind === "logo" ? logoStore : coverStore;
    const folder = kind === "logo" ? draftLogoFolder(draft_id) : launchDraftCoverFolder(draft_id);
    const parsed = URL.canParse(url) ? new URL(url) : null;
    const prefix = `/${folder}/`;
    const file = parsed?.pathname.slice(prefix.length) ?? "";
    const paired = kind === "logo" && MOTION_POSTER.test(file);
    const owned = parsed && parsed.href === url && parsed.protocol === "https:" && !parsed.username && !parsed.password &&
      !parsed.search && !parsed.hash && parsed.pathname.startsWith(prefix) && (DRAFT_MEDIA_FILE.test(file) || paired);
    // Discard malformed entries without sending them to Blob.
    if (!owned) return url;
    // A missing object is a successful delete. Retry both files until the pair is gone.
    if (paired && !await removeLaunchMediaObject(store, url.replace(/\.poster\.webp$/, ".motion.webp"), "logo_remove")) return null;
    if (await removeLaunchMediaObject(store, url, kind === "logo" ? "logo_remove" : "cover_remove")) return url;
    return null;
  }));
  const confirmed = removed.filter((url) => url !== null);
  if (confirmed.length) {
    await context.transaction((social) => social.write(TABLE, `DELETE FROM ${TABLE} WHERE url = ANY($1::text[])`, [confirmed]),
      { label: "social.launch_media_retirement_finish" });
  }
}
