import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { reserveAfterResponse, type AfterResponseReservation } from "@blast/server/lib/request-work.ts";
import type { LaunchAssetRemover } from "@blast/server/modules/launch-assets/store.ts";
import { CREATE_LOGO_FOLDER } from "@blast/server/modules/social/create/logo.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";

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

/** Drain a bounded batch after the response to a media write or publication. */
export async function scheduleRetiredLaunchMedia(
  context: Pick<SocialRequestContext, "transaction">,
  logoStore: LaunchAssetRemover | null,
  coverStore: LaunchAssetRemover | null,
  reserve?: ReserveMediaCleanup,
): Promise<void> {
  if (!logoStore && !coverStore) return;
  const cleanup = async () => {
    // Lease and release in separate transactions. A failed deletion or worker
    // exit leaves a retryable record without holding a lock during Blob I/O.
    const batch = await context.transaction((social) => social.write<RetiredMedia>(TABLE, `UPDATE ${TABLE} AS media
      SET retry_after = clock_timestamp() + INTERVAL '1 minute' FROM (
      SELECT url FROM ${TABLE} WHERE retry_after <= statement_timestamp()
        AND (CASE kind WHEN 'logo' THEN $1::boolean ELSE $2::boolean END)
      ORDER BY retry_after, url LIMIT 4 FOR UPDATE SKIP LOCKED
    ) AS ready WHERE media.url = ready.url RETURNING media.draft_id, media.url, media.kind`,
    [logoStore !== null, coverStore !== null]), { label: "social.launch_media_retirement_lease" });
    const removed = await Promise.all(batch.rows.map(async ({ draft_id, url, kind }) => {
      const store = kind === "logo" ? logoStore : coverStore;
      const folder = kind === "logo" ? draftLogoFolder(draft_id) : launchDraftCoverFolder(draft_id);
      const owned = URL.canParse(url) && new URL(url).pathname.startsWith(`/${folder}/`);
      // Discard a malformed journal entry, but never send it to Blob.
      if (!owned || await removeLaunchMediaObject(store, url, kind === "logo" ? "logo_remove" : "cover_remove")) return url;
      return null;
    }));
    const confirmed = removed.filter((url) => url !== null);
    if (confirmed.length) {
      await context.transaction((social) => social.write(TABLE, `DELETE FROM ${TABLE} WHERE url = ANY($1::text[])`, [confirmed]),
        { label: "social.launch_media_retirement_finish" });
    }
  };
  if (reserve) reserve()?.attach(cleanup);
  else await cleanup();
}
