import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { CREATOR_LINK_FIELDS, type CreatorLinks } from "@blast/core/modules/social/contracts/creator-claims.ts";
import type { SaleMetadataValues } from "@blast/core/modules/social/sales/validate.ts";
import { retireReplacedLaunchCover } from "@blast/server/modules/social/launch/media.ts";
import type { StoredCover } from "@blast/server/modules/social/sales/contracts.ts";
import { publicCover, storedCoverOf } from "@blast/server/modules/social/sales/store.ts";

type LinkField = (typeof CREATOR_LINK_FIELDS)[number];
type Body = Readonly<Partial<Record<LinkField, unknown>>>;
type Row = Readonly<{ body: Body }> & Parameters<typeof storedCoverOf>[0];

const text = (value: unknown) => (typeof value === "string" ? value : "");

const COLUMNS = "body, cover_key, cover_url, cover_width, cover_height, cover_source_width, cover_source_height";

function linksOf(launchId: string, { body, ...cover }: Row): CreatorLinks {
  return { cover: publicCover(storedCoverOf(cover)), launch_id: launchId, site: text(body.site), x_handle: text(body.x_handle), telegram: text(body.telegram), docs_url: text(body.docs_url), audit_url: text(body.audit_url) };
}

/**
 * The links of the Blast publication that created `launchId`, as its draft stores them; null without
 * one. `draftId`: the draft of a verified X assignment whose publication is not recorded yet.
 */
export async function readCreatorLinks(db: ReadableDatabase, launchId: string, draftId: string | null = null): Promise<CreatorLinks | null> {
  const { rows } = draftId === null
    ? await db.read<Row>(`SELECT ${COLUMNS} FROM social_launch_drafts WHERE published_launch_id = $1`, [launchId])
    : await db.read<Row>(`SELECT ${COLUMNS} FROM social_launch_drafts WHERE draft_id = $1 AND published_launch_id IS NULL`, [draftId]);
  return rows[0] ? linksOf(launchId, rows[0]) : null;
}

/**
 * Sets the given links on the publication's draft (null clears to ""), leaving every other field,
 * the version and `updated_at` as they were: a published draft is never edited as a draft again.
 */
export async function writeCreatorLinks(social: ModuleTransaction<"social">, launchId: string, values: SaleMetadataValues): Promise<CreatorLinks | null> {
  const change = Object.fromEntries(CREATOR_LINK_FIELDS.filter((field) => Object.hasOwn(values, field)).map((field) => [field, values[field] ?? ""]));
  const { rows } = await social.write<Row>(
    "social_launch_drafts",
    `UPDATE social_launch_drafts SET body = body || $2::jsonb WHERE published_launch_id = $1 RETURNING ${COLUMNS}`,
    [launchId, JSON.stringify(change)],
  );
  return rows[0] ? linksOf(launchId, rows[0]) : null;
}

/** The draft that holds the publication, whose folder its banners are stored in; null without a Blast publication. */
export async function publicationDraftId(db: ReadableDatabase, launchId: string): Promise<string | null> {
  const { rows } = await db.read<{ draft_id: string }>("SELECT draft_id::text FROM social_launch_drafts WHERE published_launch_id = $1", [launchId]);
  return rows[0]?.draft_id ?? null;
}

/** Sets or removes the live coin's banner and retires the one it replaces; false without a publication. */
export async function writeCreatorBanner(social: ModuleTransaction<"social">, launchId: string, cover: StoredCover | null): Promise<boolean> {
  const { rows: before } = await social.read<{ draft_id: string; cover_url: string | null }>(
    "SELECT draft_id::text, cover_url FROM social_launch_drafts WHERE published_launch_id = $1 FOR UPDATE", [launchId]);
  if (!before[0]) return false;
  await social.write(
    "social_launch_drafts",
    `UPDATE social_launch_drafts SET cover_key = $2, cover_url = $3, cover_width = $4, cover_height = $5,
      cover_source_width = $6, cover_source_height = $7 WHERE published_launch_id = $1`,
    [launchId, cover?.key ?? null, cover?.url ?? null, cover?.width ?? null, cover?.height ?? null, cover?.source?.width ?? null, cover?.source?.height ?? null],
  );
  const { draft_id: draftId, cover_url: replaced } = before[0];
  if (replaced && replaced !== cover?.url) await retireReplacedLaunchCover(social, draftId, replaced);
  return true;
}
