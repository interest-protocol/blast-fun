import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { CREATOR_LINK_FIELDS, type CreatorLinks } from "@blast/core/modules/social/contracts/creator-claims.ts";
import type { SaleMetadataValues } from "@blast/core/modules/social/sales/validate.ts";

type LinkField = (typeof CREATOR_LINK_FIELDS)[number];
type Body = Readonly<Partial<Record<LinkField, unknown>>>;

const text = (value: unknown) => (typeof value === "string" ? value : "");

function linksOf(launchId: string, body: Body): CreatorLinks {
  return { launch_id: launchId, site: text(body.site), x_handle: text(body.x_handle), telegram: text(body.telegram), docs_url: text(body.docs_url), audit_url: text(body.audit_url) };
}

/**
 * The links of the Blast publication that created `launchId`, as its draft stores them; null without
 * one. `draftId`: the draft of a verified X assignment whose publication is not recorded yet.
 */
export async function readCreatorLinks(db: ReadableDatabase, launchId: string, draftId: string | null = null): Promise<CreatorLinks | null> {
  const { rows } = draftId === null
    ? await db.read<{ body: Body }>("SELECT body FROM social_launch_drafts WHERE published_launch_id = $1", [launchId])
    : await db.read<{ body: Body }>("SELECT body FROM social_launch_drafts WHERE draft_id = $1 AND published_launch_id IS NULL", [draftId]);
  return rows[0] ? linksOf(launchId, rows[0].body) : null;
}

/**
 * Sets the given links on the publication's draft (null clears to ""), leaving every other field,
 * the version and `updated_at` as they were: a published draft is never edited as a draft again.
 */
export async function writeCreatorLinks(social: ModuleTransaction<"social">, launchId: string, values: SaleMetadataValues): Promise<CreatorLinks | null> {
  const change = Object.fromEntries(CREATOR_LINK_FIELDS.filter((field) => Object.hasOwn(values, field)).map((field) => [field, values[field] ?? ""]));
  const { rows } = await social.write<{ body: Body }>(
    "social_launch_drafts",
    "UPDATE social_launch_drafts SET body = body || $2::jsonb WHERE published_launch_id = $1 RETURNING body",
    [launchId, JSON.stringify(change)],
  );
  return rows[0] ? linksOf(launchId, rows[0].body) : null;
}
