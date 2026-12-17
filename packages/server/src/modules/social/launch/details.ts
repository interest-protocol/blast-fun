import { launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import { fromBase64, normalizeStructTag, normalizeSuiAddress, parseStructTag } from "@mysten/sui/utils";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import {
  parseLaunchDetails,
  type LaunchPageDetails,
} from "@blast/core/modules/launchpad-coin/transfer.ts";
import {
  autocommitReader,
  type ReadableDatabase,
} from "@blast/core/modules/database/transaction.ts";
import { z } from "zod";
import { launchCreatorFeeRecipient, LAUNCH_CREATOR_RECIPIENT_MAX, LAUNCH_HANDLE_MAX, LAUNCH_LINK_MAX, type LaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";

function launchFeeAssignment(verified: boolean, draft: Pick<LaunchDraft, "creator_fee_recipient" | "creator_x_handle">): Pick<LaunchPageDetails, "creatorFeeAssignment"> {
  if (!verified) return {};
  // The draft has been immutable since the server verified the handle and pinned its X ID.
  const recipient = launchCreatorFeeRecipient(draft);
  return recipient.kind === "x" ? { creatorFeeAssignment: { provider: "x", handleAtAssignment: recipient.handle } } : {};
}

export type IndexedCreation = Readonly<{
  package_id: string;
  coin_type: string;
  events: readonly Readonly<{ eventType: string; bcs: string }>[];
}>;

export function confirmsLaunch(creation: IndexedCreation, launchId: string): boolean {
  return creation.events.some((event) => {
    try {
      const type = parseStructTag(event.eventType);
      if (type.module !== "events" || type.name !== "LaunchCreated" ||
          type.address !== creation.package_id || type.typeParams.length !== 2) return false;
      return normalizeStructTag(type.typeParams[0]!) === creation.coin_type &&
        normalizeSuiAddress(launchpadEventBcs.LaunchCreated.parse(fromBase64(event.bcs)).launch_id) === launchId;
    } catch {
      return false;
    }
  });
}

/** Public projection of a confirmed publication; drafts and account identities never leave this read. */
export async function readLaunchDetails(
  launchId: string,
  database?: ReadableDatabase,
): Promise<LaunchPageDetails | null> {
  const db =
    database ??
    autocommitReader(primaryPool(), "social", {
      label: "social.launch_details",
    });
  const { rows } = await db.read<{
    body: unknown;
    creator_x_verified: boolean;
    post_quantum: string | null;
    creation: IndexedCreation | null;
    logo_url: string | null;
    cover_url: string | null;
    cover_width: number | null;
    cover_height: number | null;
  }>(
    // A pending draft is public only after its pinned transaction proves it created this launch.
    `SELECT body, logo_url, cover_url, cover_width, cover_height,
      creator_x_subject IS NOT NULL AS creator_x_verified,
      CASE WHEN publication ? 'postQuantum' THEN publication #>> '{steps,publish_coin,digest}' END AS post_quantum,
      NULL::jsonb AS creation
    FROM social_launch_drafts WHERE published_launch_id = $1
    UNION ALL
    SELECT draft.body, draft.logo_url, draft.cover_url, draft.cover_width, draft.cover_height, draft.creator_x_subject IS NOT NULL,
      NULL::text,
      jsonb_build_object('package_id', draft.publication #>> '{steps,create_launch,plan,launchpad_original_package_id}',
        'coin_type', pool.coin_type, 'events', receipt.events)
    FROM chain_read_v1.pools pool
    JOIN social_launch_drafts draft ON draft.coin_type = pool.coin_type
    JOIN chain_read_v1.transaction_evidence receipt
      ON receipt.digest = draft.publication #>> '{steps,create_launch,digest}'
      AND receipt.checkpoint = pool.created_checkpoint AND receipt.success
    WHERE NOT EXISTS (SELECT 1 FROM social_launch_drafts WHERE published_launch_id = $1)
      AND pool.pool_key = 'blast_curve:' || $1
      AND draft.published_launch_id IS NULL AND draft.creator_x_commitment IS NOT NULL`,
    [launchId],
  );
  const row = rows.find((row) => row.creation === null || confirmsLaunch(row.creation, launchId));
  if (!row) return null;
  let draft;
  try {
    // Public presentation does not depend on the draft's economic schema version.
    draft = z.object({
      tagline: z.string().max(160),
      site: z.string().max(LAUNCH_LINK_MAX),
      docs_url: z.string().max(LAUNCH_LINK_MAX),
      audit_url: z.string().max(LAUNCH_LINK_MAX),
      x_handle: z.string().max(LAUNCH_HANDLE_MAX),
      creator_x_handle: z.string().max(LAUNCH_HANDLE_MAX).optional(),
      creator_fee_recipient: z.string().max(LAUNCH_CREATOR_RECIPIENT_MAX).optional(),
      telegram: z.string().max(LAUNCH_HANDLE_MAX),
    }).parse(row.body);
  } catch {
    return null;
  }
  const links: { label: string; url: string }[] = [];
  for (const [label, raw] of [["Website", draft.site], ["Docs", draft.docs_url], ["Audit", draft.audit_url]] as const) {
    const result = normalizeSaleLink(raw);
    if (result.ok && result.value) links.push({ label, url: result.value });
  }
  const x = normalizeXHandle(draft.x_handle);
  if (x.ok && x.value) links.push({ label: "X", url: `https://x.com/${x.value}` });
  const telegram = normalizeTelegram(draft.telegram);
  if (telegram.ok && telegram.value)
    links.push({ label: "Telegram", url: `https://t.me/${telegram.value}` });
  const details = {
    tagline: draft.tagline,
    ...(row.logo_url?.startsWith("https://") ? { iconUrl: row.logo_url } : {}),
    links,
    ...(row.post_quantum && { postQuantum: row.post_quantum }),
    ...launchFeeAssignment(row.creator_x_verified, draft),
    cover:
      row.cover_url && row.cover_width && row.cover_height
        ? {
            url: row.cover_url,
            width: row.cover_width,
            height: row.cover_height,
          }
        : null,
  };
  try {
    return parseLaunchDetails(details);
  } catch {
    return null;
  }
}

/**
 * The coin's official X account (set by the admin website on a Known deployer
 * coin) as its X link, replacing any X link from the launch. A coin with no
 * launch details gets a page-only About with just that link.
 */
export function withOfficialX(details: LaunchPageDetails | null, handle: string | null): LaunchPageDetails | null {
  if (!handle) return details;
  return {
    tagline: details?.tagline ?? "",
    ...(details?.iconUrl ? { iconUrl: details.iconUrl } : {}),
    cover: details?.cover ?? null,
    links: [...(details?.links ?? []).filter((link) => link.label !== "X"), { label: "X", url: `https://x.com/${handle}` }],
  };
}
