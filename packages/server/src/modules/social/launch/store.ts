import { canonicalQuoteSql, TEST_SUI_COIN_TYPES_SQL } from "@blast/core/modules/social/read-model/test-markets.ts";
import { createStructuredLog, type LogFields } from "@blast/core/lib/logging.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { LaunchDraftSummary, LaunchPostQuantumDelivery, LaunchPostQuantumTerms, LaunchPublishPlan, LaunchPublishStepKind, LaunchShowImages } from "@blast/core/modules/social/contracts/launch.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { LaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import type { StoredCover } from "@blast/server/modules/social/sales/contracts.ts";
import type { Prepayment } from "./prepayment.ts";
import type { PublisherTransaction } from "./post-quantum.ts";
import { storedFence, type PlanFence, type SupersededVerdict } from "./reconcile.ts";
import { storedCoverOf } from "@blast/server/modules/social/sales/store.ts";

/**
 * The web runtime's side of `social_launch_drafts` (0148). Every statement
 * is keyed by the account id the route kit resolved, so a caller only ever
 * reaches its own drafts; another account's id reads as not found.
 */

export type LaunchCreatorX = Readonly<{ commitment: Buffer; subject: string }>;

export type LaunchStepPlan = Readonly<{
  digest: string;
  plan: LaunchPublishPlan;
  /**
   * A routed `create_launch`'s earliest quote expiry (`routed-payment.ts`):
   * after it an unsubmitted plan may be replaced. Absent on every other plan.
   */
  routeExpiresAtMs?: number;
}>;
export type PostQuantumPublication = LaunchPostQuantumTerms & Readonly<{
  prepayment?: Prepayment;
  handoff?: PublisherTransaction;
  delivery?: LaunchPostQuantumDelivery;
}>;
export type LaunchPublication = Readonly<{
  creator: string;
  fee: "wallet" | "sponsored";
  steps: Partial<Record<LaunchPublishStepKind, LaunchStepPlan>>;
  postQuantum?: PostQuantumPublication;
}>;

export type LaunchDraftRow = Readonly<{
  draftId: string;
  version: number;
  body: unknown;
  logoUrl: string | null;
  detachedLogoUrl: string | null;
  cover: StoredCover | null;
  /** The coin the draft published, once a later step named it. */
  coinType: string | null;
  creatorX: LaunchCreatorX | null;
  publication: LaunchPublication | null;
  publishedLaunchId: string | null;
  creationStamp: string;
  createdAtMs: number;
  updatedAtMs: number;
}>;

type RawRow = {
  draft_id: string;
  version: number;
  body: unknown;
  logo_url: string | null;
  detached_logo_url: string | null;
  cover_key: string | null;
  cover_url: string | null;
  cover_width: number | null;
  cover_height: number | null;
  cover_source_width: number | null;
  cover_source_height: number | null;
  coin_type: string | null;
  creator_x_subject: string | null;
  creator_x_commitment: Buffer | null;
  publication: LaunchPublication | null;
  published_launch_id: string | null;
  creation_stamp: string;
  created_at_ms: string;
  updated_at_ms: string;
};

const TABLE = "social_launch_drafts";
const creationStamp = "extract(epoch FROM created_at)";
const COLUMNS = `draft_id::text, version, body, logo_url, reset_media->>'logo_url' AS detached_logo_url, cover_key, cover_url, cover_width, cover_height, cover_source_width,
  cover_source_height, coin_type, creator_x_subject, creator_x_commitment, publication, published_launch_id,
  ${creationStamp}::text AS creation_stamp, (${creationStamp} * 1000)::bigint::text AS created_at_ms,
  (extract(epoch FROM updated_at) * 1000)::bigint::text AS updated_at_ms`;

const toRow = (row: RawRow): LaunchDraftRow => ({
  draftId: row.draft_id,
  version: row.version,
  body: row.body,
  logoUrl: row.logo_url,
  detachedLogoUrl: row.detached_logo_url,
  cover: storedCoverOf(row),
  coinType: row.coin_type,
  creatorX: row.creator_x_subject && row.creator_x_commitment
    ? { subject: row.creator_x_subject, commitment: row.creator_x_commitment }
    : null,
  publication: row.publication,
  publishedLaunchId: row.published_launch_id,
  creationStamp: row.creation_stamp,
  createdAtMs: Number(row.created_at_ms),
  updatedAtMs: Number(row.updated_at_ms),
});

/** Hide incompatible drafts before pagination and protect them against writes by stale tabs. */
export type LaunchDraftClient = Readonly<{ recipient: boolean; hiddenQuotes: readonly string[] }>;
const acceptedDraft = (param: number) => `(($${param}::jsonb->>'recipient')::boolean OR NOT (${TABLE}.body ? 'creator_fee_recipient'))
    AND NOT (($${param}::jsonb->'hiddenQuotes') ? lower(COALESCE(${TABLE}.body->>'quote_type', '')))`;

const READ_SQL = `SELECT ${COLUMNS} FROM ${TABLE} WHERE draft_id = $1 AND account_id = $2`;
const READ_ACTIVE_SQL = `${READ_SQL} AND abandoned_at IS NULL`;

export async function readLaunchDraft(db: ReadableDatabase, accountId: string, draftId: string, client: LaunchDraftClient, includeAbandoned = false): Promise<LaunchDraftRow | null> {
  const { rows } = await db.read<RawRow>(`${includeAbandoned ? READ_SQL : READ_ACTIVE_SQL} AND ${acceptedDraft(3)}`, [draftId, accountId, client]);
  return rows[0] ? toRow(rows[0]) : null;
}

type CreatorXRow = Readonly<{
  draft_id: string;
  account_id: string;
  published_launch_id: string | null;
  creator_x_commitment: Buffer;
  creator_x_subject: string;
  creation: LaunchStepPlan | null;
}>;

/** Prefer the confirmed launch binding. A commitment match can recover an interrupted publish. */
export async function readLaunchCreatorXRecipient(db: ReadableDatabase, launchId: string, commitment: Uint8Array): Promise<CreatorXRow | null> {
  const columns = "draft_id, account_id, published_launch_id, creator_x_commitment, creator_x_subject";
  const { rows } = await db.read<CreatorXRow>(`SELECT * FROM (
    SELECT ${columns}, NULL::jsonb AS creation FROM ${TABLE}
      WHERE published_launch_id = $1 AND creator_x_commitment IS NOT NULL
    UNION ALL
    SELECT ${columns}, publication->'steps'->'create_launch' AS creation FROM ${TABLE}
      WHERE creator_x_commitment = $2 AND published_launch_id IS DISTINCT FROM $1
  ) AS recipients ORDER BY (published_launch_id = $1) DESC NULLS LAST LIMIT 1`, [launchId, Buffer.from(commitment)]);
  return rows[0] ?? null;
}

const LIST_SQL = `SELECT draft_id::text AS id, version, COALESCE(body->>'name', '') AS name, COALESCE(body->>'symbol', '') AS symbol, logo_url,
    (extract(epoch FROM updated_at) * 1000)::bigint::text AS updated_at_ms
  FROM ${TABLE} WHERE account_id = $1 AND published_launch_id IS NULL AND abandoned_at IS NULL AND ${acceptedDraft(3)}
  ORDER BY updated_at DESC, draft_id DESC LIMIT $2`;

/** The account's unpublished drafts, most recently saved first. */
export async function listLaunchDrafts(db: ReadableDatabase, accountId: string, limit: number, client: LaunchDraftClient): Promise<LaunchDraftSummary[]> {
  const { rows } = await db.read<{ id: string; version: number; name: string; symbol: string; logo_url: string | null; updated_at_ms: string }>(LIST_SQL, [accountId, limit, client]);
  return rows.map((row) => ({ draft_id: row.id, version: row.version, name: row.name, symbol: row.symbol, logo_url: row.logo_url, updated_at_ms: Number(row.updated_at_ms) }));
}

const LOCK_ACCOUNT = `SELECT pg_advisory_xact_lock(hashtext('${TABLE}'), hashtext($1))`;
// An interrupted publication stays recoverable and does not occupy an editable draft slot.
const COUNT_SQL = `SELECT count(*)::int AS drafts FROM ${TABLE} WHERE account_id = $1
  AND coalesce(${canonicalQuoteSql("body->>'quote_type'")},'') NOT IN (${TEST_SUI_COIN_TYPES_SQL})
  AND published_launch_id IS NULL AND coin_type IS NULL AND publication IS NULL AND abandoned_at IS NULL`;

/** Reset abandons the editor draft. A pinned worker publication remains available to resume. */
/**
 * Answers whether a row was abandoned (or reserved): false when the guards kept it.
 * With `version`, a row saved past it is kept, so a stale tab cannot discard newer work;
 * without it (older clients) the current version goes.
 */
export async function abandonLaunchDraft(social: ModuleTransaction<"social">, accountId: string, draftId: string, stamp: string | undefined, client: LaunchDraftClient, version?: number): Promise<boolean> {
  if (stamp === undefined) {
    // A lost first-save response can leave the browser without a creation stamp.
    // Reserve its draft ID so even a late first insert cannot bring it back.
    const reserved = await social.write<AbandonedRow>(TABLE, `INSERT INTO ${TABLE} (draft_id, account_id, version, body, abandoned_at)
      SELECT $1, $2, 1, '{}'::jsonb, clock_timestamp()
      WHERE NOT EXISTS (SELECT 1 FROM social_presale_drafts WHERE draft_id = $1::uuid)
      ON CONFLICT (draft_id) DO UPDATE SET abandoned_at = EXCLUDED.abandoned_at
      WHERE ${TABLE}.account_id = EXCLUDED.account_id AND ${TABLE}.published_launch_id IS NULL AND ${TABLE}.coin_type IS NULL AND ${TABLE}.abandoned_at IS NULL
        AND NOT COALESCE(${TABLE}.publication ? 'postQuantum', false) AND ${acceptedDraft(3)}
        AND ($4::int IS NULL OR ${TABLE}.version = $4::int)
      RETURNING publication`,
    [draftId, accountId, client, version ?? null]);
    await recordAbandonedStep(social, accountId, draftId, reserved.rows[0]);
    return (reserved.rowCount ?? 0) > 0;
  }
  const updated = await social.write<AbandonedRow>(TABLE, `UPDATE ${TABLE} SET abandoned_at = clock_timestamp()
    WHERE draft_id = $1 AND account_id = $2 AND published_launch_id IS NULL AND coin_type IS NULL AND abandoned_at IS NULL
      AND NOT COALESCE(publication ? 'postQuantum', false)
      AND ${creationStamp} = $3::numeric AND ${acceptedDraft(4)}
      AND ($5::int IS NULL OR version = $5::int)
    RETURNING publication`, [draftId, accountId, stamp, client, version ?? null]);
  await recordAbandonedStep(social, accountId, draftId, updated.rows[0]);
  return (updated.rowCount ?? 0) > 0;
}

type AbandonedRow = Readonly<{ publication: LaunchPublication | null }>;

/** An abandoned draft keeps its first step's bytes, which the creator may still sign (#596 box 4). */
async function recordAbandonedStep(social: ModuleTransaction<"social">, accountId: string, draftId: string, abandoned: AbandonedRow | undefined): Promise<void> {
  const publication = abandoned?.publication;
  const first = publication?.steps.publish_coin;
  if (!publication || !first) return;
  await recordSupersededPlan(social, {
    draftId, accountId, step: "publish_coin", creator: publication.creator, fee: stepFee(publication, "publish_coin"), reason: "abandoned",
    plan: first.plan, executed: { digest: first.digest, transaction: first.plan.steps[0].transaction }, open: true,
  });
}
/**
 * A draft id is one draft's across both draft tables: Create (presale) drafts share the
 * `draft-covers/<draft_id>` cover folder (`sales/cover.ts`), so an id a presale draft holds is not found here.
 */
const INSERT_SQL = `INSERT INTO ${TABLE} (draft_id, account_id, version, body, reset_receipt)
  SELECT $1, $2, 1, $3::jsonb, CASE WHEN $4::uuid IS NOT NULL THEN jsonb_build_object('id', $4::uuid, 'version', 1) END
  WHERE NOT EXISTS (SELECT 1 FROM social_presale_drafts WHERE draft_id = $1::uuid)
  ON CONFLICT (draft_id) DO NOTHING RETURNING ${COLUMNS}`;
/** Only this row's current or previously detached image can become attached. */
const COVER_IMAGE_COLUMNS = ["cover_key", "cover_url", "cover_width", "cover_height", "cover_source_width", "cover_source_height"] as const;
const IMAGE_COLUMNS = ["logo_url", ...COVER_IMAGE_COLUMNS];
const detachedImageValue = (column: (typeof IMAGE_COLUMNS)[number]) => {
  const type = column.endsWith("width") || column.endsWith("height") ? "int" : "text";
  return `(reset_media->>'${column}')::${type}`;
};
// A pre-reset backend's cover write (including a DELETE of an invisible
// cover) increments version without carrying this fence forward.
const currentDetachedCover = "reset_cover_version IS NOT DISTINCT FROM version";
const carryDetachedCover = `reset_cover_version = CASE WHEN ${currentDetachedCover} THEN version + 1 ELSE reset_cover_version END,`;
const imageValue = (column: (typeof IMAGE_COLUMNS)[number], forRestore: boolean) => {
  const attached = column === "logo_url" ? "logo_url" : "cover_key";
  const coverFence = !forRestore || column === "logo_url" ? "" : " WHEN reset_cover_version IS DISTINCT FROM version THEN NULL";
  return `CASE WHEN ${attached} IS NOT NULL THEN ${column}${coverFence} ELSE ${detachedImageValue(column)} END`;
};
const showImage = (column: (typeof IMAGE_COLUMNS)[number]) => column === "logo_url" ? "$9::boolean" : "$10::boolean";
const EDIT_IMAGES_SQL = `${IMAGE_COLUMNS.map((column) =>
  `${column} = CASE WHEN ${showImage(column)} THEN ${imageValue(column, true)} END`).join(", ")},
  reset_media = NULLIF(jsonb_strip_nulls(jsonb_build_object(
    ${IMAGE_COLUMNS.map((column) =>
      `'${column}', CASE WHEN NOT ${showImage(column)} THEN ${imageValue(column, false)}${column === "logo_url" ? "" :
        ` WHEN cover_key IS NULL AND reset_cover_version IS DISTINCT FROM version THEN ${detachedImageValue(column)}`} END`).join(", ")}
  )), '{}'::jsonb),
  reset_cover_version = CASE WHEN NOT $10::boolean AND (cover_key IS NOT NULL OR ${currentDetachedCover}) THEN version + 1 END,`;

/** A published or publishing draft refuses edits. Ordinary autosaves leave images alone. */
const updateSql = (editImages: boolean) => `UPDATE ${TABLE} SET body = $4::jsonb,
  reset_receipt = CASE WHEN $6::uuid IS NOT NULL THEN jsonb_build_object('id', $6::uuid, 'version', version + 1) END,
  ${editImages ? EDIT_IMAGES_SQL : carryDetachedCover} version = version + 1, updated_at = clock_timestamp()
  WHERE draft_id = $1 AND account_id = $2
    AND ($8::numeric IS NULL OR ${creationStamp} = $8::numeric)
    AND (version = $3 OR ($7::uuid IS NOT NULL AND version::bigint = $3::int::bigint + 1
      AND reset_receipt = jsonb_build_object('id', $7::uuid, 'version', version)))
    AND coin_type IS NULL AND publication IS NULL AND published_launch_id IS NULL AND abandoned_at IS NULL
    AND ${acceptedDraft(5)}${editImages ? `
    AND NOT ($10::boolean AND cover_key IS NULL AND reset_media->>'cover_key' IS NOT NULL AND NOT ${currentDetachedCover})` : ""}
  RETURNING ${COLUMNS}`;

export type LaunchSaveOutcome =
  | Readonly<{ kind: "saved"; row: LaunchDraftRow }>
  | Readonly<{ kind: "conflict"; stored: LaunchDraftRow }>
  | Readonly<{ kind: "not_found" }>;

/**
 * Creates (`version` 0) or replaces (`version` = the stored one) a draft in
 * one transaction; a create beyond `limit` editable drafts is `draft_limit`.
 */
export async function saveLaunchDraft(
  social: ModuleTransaction<"social">,
  input: Readonly<{ accountId: string; draftId: string; version: number; draft: LaunchDraft; limit: number; client: LaunchDraftClient; showImages?: LaunchShowImages; resetReceipt?: string; afterReset?: string; creationStamp?: string }>,
): Promise<LaunchSaveOutcome> {
  const body = JSON.stringify(input.draft);
  // A continuation at version zero may only update the row its receipt
  // created. It must not create one in a replacement session.
  if (input.version === 0 && !input.afterReset) {
    await social.read(LOCK_ACCOUNT, [input.accountId]);
    const existing = await readLaunchDraft(social, input.accountId, input.draftId, input.client);
    if (existing) return { kind: "conflict", stored: existing };
    const { rows: counted } = await social.read<{ drafts: number }>(COUNT_SQL, [input.accountId]);
    if ((counted[0]?.drafts ?? 0) >= input.limit) throw new SocialRouteError("draft_limit");
    const { rows } = await social.write<RawRow>(TABLE, INSERT_SQL, [input.draftId, input.accountId, body, input.resetReceipt ?? null]);
    return rows[0] ? { kind: "saved", row: toRow(rows[0]) } : { kind: "not_found" };
  }
  const { showImages } = input;
  const { rows } = await social.write<RawRow>(TABLE, updateSql(Boolean(showImages)), [
    input.draftId, input.accountId, input.version, body, input.client, input.resetReceipt ?? null, input.afterReset ?? null,
    input.creationStamp ?? null, ...(showImages ? [showImages.logo, showImages.cover] : []),
  ]);
  if (rows[0]) return { kind: "saved", row: toRow(rows[0]) };
  const stored = await readLaunchDraft(social, input.accountId, input.draftId, input.client);
  return stored ? { kind: "conflict", stored } : { kind: "not_found" };
}


/**
 * The one field a publishing draft may still change (owner ruling
 * 2026-12-05): the creator's own first buy. The name, ticker and decimals are
 * on chain and the saved publication is pinned to them, so everything else
 * stays frozen.
 *
 * Three things happen in this one statement, so none of them can be seen
 * apart. The saved `create_launch` plan goes, because it is built around the
 * old amount: a changed first buy must never be paired with it or with its
 * digest. It must be the plan the caller judged — `$5`, the one it read and
 * found spent — or a plan saved since is being thrown away unseen. And the
 * steps that stay are restamped to the new version, because a plan carries the
 * version it was built for and the browser refuses one that does not match the
 * draft it is resuming; their bytes and digests are untouched, so the coin is
 * never published twice.
 */
const FIRST_BUY_SQL = `UPDATE ${TABLE}
  SET body = jsonb_set(body, '{first_buy}', $4::jsonb),
    publication = jsonb_set(
      publication #- '{steps,create_launch}',
      '{steps}',
      (SELECT COALESCE(jsonb_object_agg(step, jsonb_set(saved, '{plan,version}', to_jsonb(version + 1))), '{}'::jsonb)
         FROM jsonb_each((publication #- '{steps,create_launch}') -> 'steps') AS kept(step, saved))
    ),
    version = version + 1, updated_at = clock_timestamp()
  WHERE draft_id = $1 AND account_id = $2 AND version = $3 AND abandoned_at IS NULL
    AND publication IS NOT NULL AND published_launch_id IS NULL
    AND publication #> '{steps,create_launch}' IS NOT DISTINCT FROM $5::jsonb
    AND ${creationStamp} = $6::numeric
  RETURNING ${COLUMNS}`;

/**
 * Changes a publishing draft's first buy, under the row's lock, and answers
 * the new row; null when the draft is not the account's, moved on, has no
 * publication to rescue, or holds a creation plan other than `creation`, the
 * one the caller judged (null when it read none).
 */
export async function changeLaunchFirstBuy(
  social: ModuleTransaction<"social">,
  accountId: string,
  draftId: string,
  version: number,
  firstBuy: number,
  creation: LaunchStepPlan | null,
  generation: string,
  /** How the dropped `creation` stands (`failed` cannot land, `pending` may) and the first buy it was built for. */
  spent?: Readonly<{ status: "failed" | "pending"; firstBuy: number }>,
): Promise<LaunchDraftRow | null> {
  const { rows } = await social.write<RawRow>(TABLE, FIRST_BUY_SQL, [draftId, accountId, version, JSON.stringify(firstBuy), creation === null ? null : JSON.stringify(creation), generation]);
  const row = rows[0] ? toRow(rows[0]) : null;
  if (row?.publication && creation && spent) {
    await recordSupersededPlan(social, {
      draftId, accountId, step: "create_launch", creator: row.publication.creator, fee: stepFee(row.publication, "create_launch"),
      reason: "first_buy_changed", plan: creation.plan, executed: { digest: creation.digest, transaction: creation.plan.steps[0].transaction },
      open: spent.status === "pending", figures: creationFigures(row.body, creation, spent.firstBuy),
    });
  }
  return row;
}

const LOGO_SQL = `UPDATE ${TABLE} SET logo_url = $3, reset_media = NULLIF(reset_media - 'logo_url', '{}'::jsonb),
  ${carryDetachedCover} version = version + 1, updated_at = clock_timestamp()
  WHERE draft_id = $1 AND account_id = $2 AND version = $5 AND abandoned_at IS NULL
    AND coin_type IS NULL AND publication IS NULL AND ${acceptedDraft(4)}
    AND ${creationStamp} = $6::numeric
    AND (NOT $7::boolean OR logo_url = $3 OR reset_media->>'logo_url' = $3)
  RETURNING ${COLUMNS}`;

/** A delayed upload must still target the original draft; reuse also needs the same object. */
export async function setLaunchLogo(
  social: ModuleTransaction<"social">,
  input: { accountId: string; draftId: string; url: string; client: LaunchDraftClient; version: number; creationStamp: string; source: "reuse" | "upload" },
): Promise<LaunchDraftRow | null> {
  const { accountId, draftId, url, client, version, creationStamp, source } = input;
  const { rows } = await social.write<RawRow>(TABLE, LOGO_SQL, [draftId, accountId, url, client, version, creationStamp, source === "reuse"]);
  return rows[0] ? toRow(rows[0]) : null;
}

const COVER_SQL = `UPDATE ${TABLE}
  SET cover_key = $3, cover_url = $4, cover_width = $5, cover_height = $6, cover_source_width = $7, cover_source_height = $8,
    reset_cover_version = NULL, reset_media = NULLIF(reset_media - ARRAY[${COVER_IMAGE_COLUMNS.map((column) => `'${column}'`).join(", ")}], '{}'::jsonb),
    version = version + 1, updated_at = clock_timestamp()
  WHERE draft_id = $1 AND account_id = $2 RETURNING ${COLUMNS}`;

type LaunchCoverOutcome =
  | Readonly<{ kind: "changed"; row: LaunchDraftRow }>
  | Readonly<{ kind: "conflict"; stored: LaunchDraftRow }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "published" }>;

export type LaunchCoverChange =
  | Readonly<{ kind: "remove" }>
  | Readonly<{ kind: "reuse" | "upload"; cover: StoredCover; creationStamp: string }>;

/** Changes the cover only at the expected version, under the row's lock. */
export async function setLaunchCover(
  social: ModuleTransaction<"social">,
  accountId: string,
  draftId: string,
  change: LaunchCoverChange,
  client: LaunchDraftClient,
  version: number,
): Promise<LaunchCoverOutcome> {
  const { rows: before } = await social.read<RawRow>(
    `${READ_ACTIVE_SQL} AND ${acceptedDraft(3)} FOR UPDATE`,
    [draftId, accountId, client],
  );
  if (!before[0]) return { kind: "not_found" };
  if (before[0].coin_type !== null || before[0].publication !== null) return { kind: "published" };
  const cover = change.kind === "remove" ? null : change.cover;
  if (before[0].version !== version ||
      (change.kind !== "remove" && before[0].creation_stamp !== change.creationStamp) ||
      (change.kind === "reuse" && before[0].cover_url !== change.cover.url)) {
    return { kind: "conflict", stored: toRow(before[0]) };
  }
  const { rows } = await social.write<RawRow>(TABLE, COVER_SQL, [
    draftId, accountId, cover?.key ?? null, cover?.url ?? null, cover?.width ?? null, cover?.height ?? null,
    cover?.source?.width ?? null, cover?.source?.height ?? null,
  ]);
  return rows[0] ? { kind: "changed", row: toRow(rows[0]) } : { kind: "not_found" };
}

const COIN_SQL = `UPDATE ${TABLE} SET coin_type = $3, updated_at = clock_timestamp()
  WHERE draft_id = $1 AND account_id = $2 AND coin_type IS NULL AND publication IS NOT NULL RETURNING ${COLUMNS}`;

/**
 * Records, once, the coin the draft's first transaction published. A second,
 * different coin is a conflict: one draft never launches two coins.
 */
export async function recordLaunchCoin(social: ModuleTransaction<"social">, accountId: string, draftId: string, coinType: string): Promise<"recorded" | "already" | "conflict" | "not_found"> {
  const { rows: before } = await social.read<RawRow>(`${READ_ACTIVE_SQL} FOR UPDATE`, [draftId, accountId]);
  const current = before[0];
  if (!current) return "not_found";
  if (current.coin_type === coinType) return "already";
  if (current.coin_type !== null) return "conflict";
  const { rows } = await social.write<RawRow>(TABLE, COIN_SQL, [draftId, accountId, coinType]);
  return rows[0] ? "recorded" : "conflict";
}

const PUBLISHED_SQL = `UPDATE ${TABLE} SET published_launch_id = $3, published_at = clock_timestamp(), updated_at = clock_timestamp(),
  reset_media = NULL, reset_cover_version = NULL, reset_receipt = NULL
  WHERE draft_id = $1 AND account_id = $2 AND published_launch_id IS NULL AND coin_type IS NOT NULL RETURNING ${COLUMNS}`;

export type LaunchPublishedOutcome =
  | Readonly<{ kind: "recorded"; row: LaunchDraftRow }>
  | Readonly<{ kind: "already"; row: LaunchDraftRow }>
  | Readonly<{ kind: "conflict" }>
  | Readonly<{ kind: "not_found" }>;

/** Records, once, the launch the draft became. */
export async function recordLaunchPublished(social: ModuleTransaction<"social">, accountId: string, draftId: string, launchId: string, confirmedDigest?: string): Promise<LaunchPublishedOutcome> {
  const { rows: before } = await social.read<RawRow>(
    `${READ_SQL} FOR UPDATE`,
    [draftId, accountId],
  );
  const current = before[0];
  if (!current) return { kind: "not_found" };
  if (current.published_launch_id === launchId) return { kind: "already", row: toRow(current) };
  if (current.published_launch_id !== null || current.coin_type === null) return { kind: "conflict" };
  if (current.publication?.postQuantum && (!confirmedDigest || current.publication.steps.create_launch?.digest !== confirmedDigest)) return { kind: "conflict" };
  const taken = await social.read<{ draft_id: string }>(`SELECT draft_id::text FROM ${TABLE} WHERE published_launch_id = $1`, [launchId]);
  if (taken.rows.length > 0) return { kind: "conflict" };
  const { rows } = await social.write<RawRow>(TABLE, PUBLISHED_SQL, [draftId, accountId, launchId]);
  if (!rows[0]) return { kind: "conflict" };
  return { kind: "recorded", row: toRow(rows[0]) };
}

/** Reopen only the same failed first step. A racing retry or confirmed coin keeps its publication. */
export async function reopenLaunchDraft(social: ModuleTransaction<"social">, accountId: string, draftId: string, version: number, saved: LaunchStepPlan, expectedCreationStamp: string, limit: number, owner: Readonly<{ creator: string; fee: LaunchPublication["fee"] }>): Promise<LaunchDraftRow | null> {
  await social.read(LOCK_ACCOUNT, [accountId]);
  const { rows: counted } = await social.read<{ drafts: number }>(COUNT_SQL, [accountId]);
  if ((counted[0]?.drafts ?? 0) >= limit) throw new SocialRouteError("draft_limit");
  const { rows } = await social.write<RawRow>(TABLE, `UPDATE ${TABLE}
    SET publication = NULL, creator_x_subject = NULL, creator_x_commitment = NULL,
      version = version + 1, updated_at = clock_timestamp()
    WHERE draft_id = $1 AND account_id = $2 AND version = $3 AND abandoned_at IS NULL
      AND coin_type IS NULL AND published_launch_id IS NULL
      AND publication #> '{steps,publish_coin}' = $4::jsonb AND ${creationStamp} = $5::numeric
      AND NOT (publication->'steps' ?| array['register_currency', 'create_launch'])
    RETURNING ${COLUMNS}`, [draftId, accountId, version, JSON.stringify(saved), expectedCreationStamp]);
  if (!rows[0]) return null;
  // The node reported the step failed before this was asked, so its digest can never land.
  await recordSupersededPlan(social, {
    draftId, accountId, step: "publish_coin", creator: owner.creator, fee: owner.fee, reason: "reopened",
    plan: saved.plan, executed: { digest: saved.digest, transaction: saved.plan.steps[0].transaction }, open: false,
  });
  return toRow(rows[0]);
}

const DELETE_SQL = `DELETE FROM ${TABLE} WHERE draft_id = $1 AND account_id = $2 AND coin_type IS NULL AND publication IS NULL AND abandoned_at IS NULL AND ${acceptedDraft(3)}`;

/** Removes a draft whose coin was never published; a published coin's draft stays as its record. */
export async function deleteLaunchDraft(social: ModuleTransaction<"social">, accountId: string, draftId: string, client: LaunchDraftClient): Promise<boolean> {
  return ((await social.write(TABLE, DELETE_SQL, [draftId, accountId, client])).rowCount ?? 0) > 0;
}

/** Admit both allowances in the same transaction that pins the worker plan. */
export async function reservePostQuantumPublication(social: ModuleTransaction<"social">, accountId: string): Promise<void> {
  const quota = "social_launch_post_quantum_quota";
  const { rowCount } = await social.write(quota, `INSERT INTO ${quota} (utc_day, used, accounts)
    VALUES ((transaction_timestamp() AT TIME ZONE 'UTC')::date, 1, jsonb_build_object($1::text, 1))
    ON CONFLICT (utc_day) DO UPDATE SET
      used = ${quota}.used + 1,
      accounts = jsonb_set(${quota}.accounts, ARRAY[$1::text], to_jsonb(COALESCE((${quota}.accounts->>$1)::int, 0) + 1))
    WHERE ${quota}.used < 10 AND COALESCE((${quota}.accounts->>$1)::int, 0) < 3`, [accountId]);
  if (!rowCount) throw quotaExceeded();
}

function quotaExceeded() {
  const seconds = Math.ceil((86_400_000 - Date.now() % 86_400_000) / 1000);
  return new SocialRouteError("rate_limited", { retryAfterSeconds: seconds });
}

// Do not consume a publish slot for opening or cancelling a wallet prompt.
export async function checkPostQuantumAllowance(social: ModuleTransaction<"social">, accountId: string) {
  const { rows } = await social.read(`SELECT 1 FROM social_launch_post_quantum_quota
    WHERE utc_day = (transaction_timestamp() AT TIME ZONE 'UTC')::date
    AND (used >= 10 OR COALESCE((accounts->>$1::text)::int, 0) >= 3)`, [accountId]);
  if (rows.length) throw quotaExceeded();
}

function assertPrepaymentStep(worker: PostQuantumPublication | undefined, step: LaunchPublishStepKind, replaces: LaunchReplacement | null) {
  if (!worker?.prepayment) return;
  if (step === "publish_coin" ? replaces !== null : !worker.delivery || worker.prepayment.state !== "paid") {
    throw new SocialRouteError("draft_conflict");
  }
}

/** Only the winner is returned to a signer. Every retry returns the same executable bytes. */
export async function saveLaunchPublication(social: ModuleTransaction<"social">, accountId: string, draftId: string, version: number, creator: string, fee: LaunchPublication["fee"], step: LaunchPublishStepKind, proposed: LaunchStepPlan, replaces: LaunchReplacement | null, creatorX: LaunchCreatorX | null, postQuantum?: PostQuantumPublication): Promise<LaunchStepPlan> {
  const { rows } = await social.read<RawRow>(`${READ_ACTIVE_SQL} FOR UPDATE`, [draftId, accountId]);
  const row = rows[0];
  if (!row) throw new SocialRouteError("not_found");
  if (row.version !== version || row.published_launch_id !== null) throw new SocialRouteError("draft_conflict");
  const publication: LaunchPublication = row.publication ?? { creator, fee, steps: {}, postQuantum };
  if (publication.creator !== creator || publication.fee !== fee) throw new SocialRouteError("draft_published");
  if (step === "publish_coin" && (publication.postQuantum?.worker !== postQuantum?.worker ||
    Boolean(publication.postQuantum?.prepayment) !== Boolean(postQuantum?.prepayment) || publication.postQuantum?.fee_mist !== postQuantum?.fee_mist)) throw new SocialRouteError("draft_published");
  assertPrepaymentStep(publication.postQuantum, step, replaces);
  const current = publication.steps[step];
  if (current && (current.digest !== replaces?.digest || (step === "publish_coin" && publication.postQuantum?.handoff))) return current;
  if (current && replaces) await recordReplacedStep(social, { accountId, draftId, step, publication, current, proposed, reason: replaces.reason, body: row.body });
  if (step === "publish_coin" && postQuantum) {
    const admit = postQuantum.prepayment ? checkPostQuantumAllowance : reservePostQuantumPublication;
    await admit(social, accountId);
  }
  const next = { ...publication, steps: { ...publication.steps, [step]: proposed } };
  await social.write(TABLE, `UPDATE ${TABLE}
    SET publication = $3::jsonb, updated_at = clock_timestamp(),
      creator_x_subject = COALESCE(creator_x_subject, $4),
      creator_x_commitment = COALESCE(creator_x_commitment, $5)
    WHERE draft_id = $1 AND account_id = $2`,
  [draftId, accountId, JSON.stringify(next), creatorX?.subject ?? null, creatorX?.commitment ?? null]);
  return proposed;
}

/** Stores the venue and pool fee a published coin's creation was built on, under the draft row lock `saveLaunchPublication` took. */
export async function setLaunchPool(social: ModuleTransaction<"social">, accountId: string, draftId: string, { venue, pool_fee }: Pick<LaunchDraft, "venue" | "pool_fee">): Promise<void> {
  await social.write(TABLE, `UPDATE ${TABLE} SET body = body || $3::jsonb WHERE draft_id = $1 AND account_id = $2`, [draftId, accountId, JSON.stringify({ venue, pool_fee })]);
}

/**
 * The step a publish replaces, recorded before the draft drops it. Registration
 * is never recorded (it creates nothing a draft could lose), nor bytes the
 * replacement repeats exactly.
 */
async function recordReplacedStep(social: ModuleTransaction<"social">, replaced: Readonly<{
  accountId: string; draftId: string; step: LaunchPublishStepKind; publication: LaunchPublication;
  current: LaunchStepPlan; proposed: LaunchStepPlan; reason: LaunchReplacement["reason"]; body: unknown;
}>): Promise<void> {
  const { step, publication, current } = replaced;
  if (step === "register_currency" || replaced.proposed.digest === current.digest) return;
  await recordSupersededPlan(social, {
    draftId: replaced.draftId, accountId: replaced.accountId, step, creator: publication.creator, fee: stepFee(publication, step), reason: replaced.reason,
    plan: current.plan, executed: { digest: current.digest, transaction: current.plan.steps[0].transaction },
    open: replaced.reason !== "failed", figures: step === "create_launch" ? creationFigures(replaced.body, current) : undefined,
  });
}

/** Keep the verified refs after the serving node has pruned either transaction. */
export async function saveWorkerDelivery(social: ModuleTransaction<"social">, input: Readonly<{
  accountId: string;
  draftId: string;
  publicationDigest: string;
  handoffDigest: string;
  delivery: LaunchPostQuantumDelivery;
}>): Promise<LaunchPostQuantumDelivery> {
  const { accountId, draftId, publicationDigest, handoffDigest, delivery } = input;
  const { rows } = await social.read<RawRow>(`${READ_ACTIVE_SQL} FOR UPDATE`, [draftId, accountId]);
  const publication = rows[0]?.publication;
  const worker = publication?.postQuantum;
  if (!worker || worker.handoff?.digest !== handoffDigest || publication?.steps.publish_coin?.digest !== publicationDigest) {
    throw new SocialRouteError("draft_conflict");
  }
  if (worker.delivery) return worker.delivery;
  await social.write(TABLE, `UPDATE ${TABLE}
    SET publication = jsonb_set(publication, '{postQuantum,delivery}', $3::jsonb), updated_at = clock_timestamp()
    WHERE draft_id = $1 AND account_id = $2`, [draftId, accountId, JSON.stringify(delivery)]);
  return delivery;
}

/** Records the handoff bytes before any publisher signs them. Competing callers reuse the winner. */
export async function saveWorkerHandoff(social: ModuleTransaction<"social">, input: Readonly<{
  accountId: string;
  draftId: string;
  publicationDigest: string;
  proposed: PublisherTransaction;
  replaces: string | null;
}>): Promise<PublisherTransaction> {
  const { accountId, draftId, publicationDigest, proposed, replaces } = input;
  const { rows } = await social.read<RawRow>(`${READ_ACTIVE_SQL} FOR UPDATE`, [draftId, accountId]);
  const publication = rows[0]?.publication;
  if (!publication?.postQuantum || publication.steps.publish_coin?.digest !== publicationDigest) {
    throw new SocialRouteError("draft_conflict");
  }
  const current = publication.postQuantum.handoff;
  if (current && (current.digest !== replaces || publication.postQuantum.delivery)) return current;
  await social.write(TABLE, `UPDATE ${TABLE}
    SET publication = jsonb_set(publication, '{postQuantum,handoff}', $3::jsonb), updated_at = clock_timestamp()
    WHERE draft_id = $1 AND account_id = $2`, [draftId, accountId, JSON.stringify(proposed)]);
  return proposed;
}

/*
 * Superseded publication digests (0218). A draft keeps one plan per step, so
 * every write that drops a digest which might still land records it here, in
 * the same transaction and under the draft's row lock: nothing can see the
 * draft without its old digest and without this row. The backend's sweep
 * (`superseded.ts`) settles each row from the chain. Lock order is the draft
 * row, then these rows, everywhere.
 */
const SUPERSEDED = "social_launch_superseded_plans";

/** Open rows of one draft step at which the next one is counted as a backlog, once per crossing. */
const SUPERSEDED_BACKLOG_ALERTS: readonly number[] = [16, 64];
/** Open rows one draft step keeps. Each one recorded beyond it drops the oldest that nothing depends on. */
export const SUPERSEDED_OPEN_CEILING = 256;
/** Settled rows one draft step keeps; the oldest void ones beyond it go. */
export const SUPERSEDED_SETTLED_LIMIT = 32;

export type SupersededStep = "publish_coin" | "create_launch" | "payment";
export type SupersededReason = "failed" | "route_expired" | "unrouted" | "expired" | "first_buy_changed" | "reopened" | "abandoned" | "refunded" | "payment_renewed";
export type SupersededFee = "wallet" | "sponsored" | "worker";
export type SupersededOutcome = "open" | "void" | "landed" | "adopted";
/** Why `savedPlan` let a stored step go: `failed` cannot land; the others may. `expired`: it was built on a venue that has closed since. */
export type LaunchReplacement = Readonly<{ digest: string; reason: "failed" | "route_expired" | "unrouted" | "expired" }>;

export type SupersededPlan = Readonly<{
  draftId: string;
  accountId: string;
  step: SupersededStep;
  creator: string;
  fee: SupersededFee;
  reason: SupersededReason;
  /** The plan the digest belonged to: its version, deployment and sponsor reservation. */
  plan: LaunchPublishPlan;
  /** The superseded bytes themselves, for the fence; a payment's are not the plan's own step. */
  executed: Readonly<{ digest: string; transaction: string }>;
  /** Whether the digest may still land. */
  open: boolean;
  figures?: Readonly<Record<string, string | number | boolean | null>>;
}>;

/** A Sui transaction digest as 0218's `digest` check accepts it. */
const TRANSACTION_DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const OPEN_COUNT_SQL = `SELECT count(*)::int AS open FROM ${SUPERSEDED}
  WHERE draft_id = $1 AND step = $2 AND outcome = 'open' AND digest <> $3`;

// A void row gets one confirming re-check ten minutes on (the sweep clears it):
// a route's `failed` may rest on a fence proof rather than an on-chain failure.
const RECORD_SQL = `INSERT INTO ${SUPERSEDED} (digest, draft_id, account_id, step, creator, fee, reason, plan_version,
    deployment_fingerprint, launchpad_original_package_id, core_original_package_id, reservation_id, fence, figures,
    outcome, settled_at, next_check_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid, $13::jsonb, $14::jsonb,
    CASE WHEN $15::boolean THEN 'open' ELSE 'void' END,
    CASE WHEN $15::boolean THEN NULL ELSE clock_timestamp() END,
    clock_timestamp() + CASE WHEN $15::boolean THEN interval '1 minute' ELSE interval '10 minutes' END)
  ON CONFLICT (digest) DO NOTHING`;

const PRUNE_SQL = `DELETE FROM ${SUPERSEDED} WHERE outcome = 'void' AND digest IN (
  SELECT digest FROM ${SUPERSEDED} WHERE draft_id = $1 AND step = $2 AND outcome <> 'open'
  ORDER BY superseded_at DESC, digest DESC OFFSET ${SUPERSEDED_SETTLED_LIMIT})`;

/**
 * Records a digest the caller's write is about to drop, under the draft row
 * lock the caller holds. It never refuses that write: a creator may replace a
 * pending plan as often as they like, because a coin can launch only once
 * whichever of its creations lands. A digest already recorded keeps its first
 * row. Anything that is not a transaction digest (base58, as the table checks)
 * names nothing the chain could land, and is skipped, and counted, rather than
 * failing the write that drops it.
 */
export async function recordSupersededPlan(social: ModuleTransaction<"social">, superseded: SupersededPlan): Promise<void> {
  const { draftId, accountId, step, plan, executed } = superseded;
  if (!TRANSACTION_DIGEST.test(executed.digest)) {
    observeMetric("social.launch", { operation: "superseded", outcome: "invalid_digest" });
    return;
  }
  const reservation = step === "payment" ? null : plan.steps[0]?.sponsorship?.reservation_id ?? null;
  // Bytes that do not parse have no fence: SQL NULL, never JSON `null`, which the table's check rejects.
  const fence = storedFence(executed.transaction);
  const { rowCount } = await social.write(SUPERSEDED, RECORD_SQL, [
    executed.digest, draftId, accountId, step, superseded.creator, superseded.fee, superseded.reason, plan.version,
    plan.deployment_fingerprint ?? null, plan.launchpad_original_package_id, plan.core_original_package_id ?? null, reservation,
    fence ? JSON.stringify(fence) : null, superseded.figures ? JSON.stringify(superseded.figures) : null, superseded.open,
  ]);
  if (!superseded.open) await pruneSupersededPlans(social, draftId, step);
  else if (rowCount) await boundOpenHistory(social, draftId, step, executed.digest);
}

const DROPPABLE_SQL = `SELECT s.digest FROM ${SUPERSEDED} s
  WHERE s.draft_id = $1 AND s.step = $2 AND s.digest <> $3 AND s.outcome = 'open' AND s.landed IS NULL
    AND s.step <> 'payment' AND s.fee <> 'worker'
    AND NOT EXISTS (SELECT 1 FROM ${TABLE} d WHERE d.draft_id = s.draft_id AND d.publication ? 'postQuantum')
  ORDER BY s.superseded_at, s.digest LIMIT 1 FOR UPDATE OF s SKIP LOCKED`;

/**
 * Bounds what one draft step's open history stores, after `recorded` joined it.
 * Counts the crossing at `SUPERSEDED_BACKLOG_ALERTS`; at
 * `SUPERSEDED_OPEN_CEILING` drops the oldest open row, naming it in an error
 * log first so it can be traced by hand. Never dropped: a row tied to a
 * separate payment (a worker's, or any of a post-quantum draft) or already seen
 * on chain. Rows the sweep holds are passed over, so this never waits on it.
 * With nothing to drop the history simply grows: it never fails the caller.
 */
async function boundOpenHistory(social: ModuleTransaction<"social">, draftId: string, step: SupersededStep, recorded: string): Promise<void> {
  const { rows: [count] } = await social.read<{ open: number }>(OPEN_COUNT_SQL, [draftId, step, recorded]);
  const open = count?.open ?? 0;
  if (SUPERSEDED_BACKLOG_ALERTS.includes(open)) observeMetric("social.launch", { operation: "superseded", outcome: "open_backlog", step, open });
  if (open < SUPERSEDED_OPEN_CEILING) return;
  const { rows: [oldest] } = await social.read<{ digest: string }>(DROPPABLE_SQL, [draftId, step, recorded]);
  if (!oldest) {
    logHistoryError({ outcome: "ceiling_passed", draft_id: draftId, step, open });
    return;
  }
  logHistoryError({ outcome: "dropped", digest: oldest.digest, draft_id: draftId, step });
  await social.write(SUPERSEDED, `DELETE FROM ${SUPERSEDED} WHERE digest = $1 AND outcome = 'open' AND landed IS NULL`, [oldest.digest]);
  observeMetric("social.launch", { operation: "superseded", outcome: "dropped" });
}

const historyErrors = createStructuredLog((line) => console.error(line), [], "error");

/** Names history rows by digest, draft and step only. A log that cannot be written must not fail the creator's write. */
function logHistoryError(fields: LogFields): void {
  try {
    historyErrors("social.launch_superseded", fields);
  } catch { /* The write goes on without its log line. */ }
}

/** Keeps a draft step's settled history at `SUPERSEDED_SETTLED_LIMIT`, dropping the oldest void rows beyond it. */
export async function pruneSupersededPlans(social: ModuleTransaction<"social">, draftId: string, step: SupersededStep): Promise<void> {
  await social.write(SUPERSEDED, PRUNE_SQL, [draftId, step]);
}

/** The figures a superseded `create_launch` is remembered by: the first buy it would have made, in which quote, and whether it swapped. */
export function creationFigures(body: unknown, saved: LaunchStepPlan, firstBuy?: number): Readonly<Record<string, string | number | boolean | null>> {
  const stored = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const amount = firstBuy ?? stored.first_buy;
  return {
    first_buy: typeof amount === "number" || typeof amount === "string" ? amount : null,
    quote_type: typeof stored.quote_type === "string" ? stored.quote_type : null,
    routed: saved.routeExpiresAtMs !== undefined,
  };
}

/** The fee that paid a stored step's gas: a worker publication's first step is the worker's own. */
function stepFee(publication: LaunchPublication, step: LaunchPublishStepKind): SupersededFee {
  return step === "publish_coin" && publication.postQuantum ? "worker" : publication.fee;
}

/** A row of `social_launch_superseded_plans` as the sweep reads it. */
export type SupersededPlanRow = Readonly<{
  digest: string;
  draftId: string;
  accountId: string;
  step: SupersededStep;
  creator: string;
  fee: SupersededFee;
  reason: SupersededReason;
  launchpadOriginalPackageId: string;
  coreOriginalPackageId: string | null;
  fence: PlanFence | null;
  outcome: SupersededOutcome;
  /** The draft's stored bytes for this digest, when the row has no fence yet (a backfilled abandonment). */
  transaction: string | null;
}>;

type RawSupersededRow = {
  digest: string;
  draft_id: string;
  account_id: string;
  step: SupersededStep;
  creator: string;
  fee: SupersededFee;
  reason: SupersededReason;
  launchpad_original_package_id: string;
  core_original_package_id: string | null;
  fence: PlanFence | null;
  outcome: SupersededOutcome;
  transaction: string | null;
};

const SUPERSEDED_COLUMNS = (alias: string) => `${alias}.digest, ${alias}.draft_id::text, ${alias}.account_id::text, ${alias}.step, ${alias}.creator,
  ${alias}.fee, ${alias}.reason, ${alias}.launchpad_original_package_id, ${alias}.core_original_package_id, ${alias}.fence, ${alias}.outcome,
  CASE WHEN ${alias}.fence IS NULL AND ${alias}.step <> 'payment' THEN (
    SELECT d.publication #>> ARRAY['steps', ${alias}.step, 'plan', 'steps', '0', 'transaction'] FROM ${TABLE} d
    WHERE d.draft_id = ${alias}.draft_id AND d.account_id = ${alias}.account_id AND d.publication #>> ARRAY['steps', ${alias}.step, 'digest'] = ${alias}.digest
  ) END AS transaction`;

const toSupersededRow = (row: RawSupersededRow): SupersededPlanRow => ({
  digest: row.digest,
  draftId: row.draft_id,
  accountId: row.account_id,
  step: row.step,
  creator: row.creator,
  fee: row.fee,
  reason: row.reason,
  launchpadOriginalPackageId: row.launchpad_original_package_id,
  coreOriginalPackageId: row.core_original_package_id,
  fence: row.fence,
  outcome: row.outcome,
  transaction: row.transaction,
});

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** How long after its last check an open row is read again, by its age: `[age below, wait]`. Past the last, never (the row stays open). */
export const SUPERSEDED_BACKOFF: readonly (readonly [ageBelowMs: number, waitMs: number])[] = [
  [HOUR_MS, MINUTE_MS],
  [DAY_MS, 10 * MINUTE_MS],
  [30 * DAY_MS, 6 * HOUR_MS],
];
/** One confirming re-check of a row voided by a fence proof, and the retry of a last check whose read fails. */
export const SUPERSEDED_RECHECK_MS = 10 * MINUTE_MS;

/** The wait before an open row of this age is read again, or null once it is past the schedule. */
export function supersededBackoffMs(ageMs: number): number | null {
  return SUPERSEDED_BACKOFF.find(([below]) => ageMs < below)?.[1] ?? null;
}

const BACKOFF_SQL = SUPERSEDED_BACKOFF.map(([below, wait]) =>
  `WHEN s.superseded_at > now() - interval '${below} milliseconds' THEN now() + interval '${wait} milliseconds'`).join(" ");
/** The age past which an open row's successful read is its last. */
const SUPERSEDED_SCHEDULE_MS = SUPERSEDED_BACKOFF.at(-1)![0];

export const SUPERSEDED_CLAIM_LIMIT = 20;
/** Of those, the most one draft takes, so a long history does not hold up every other draft's. */
export const SUPERSEDED_CLAIM_DRAFT_LIMIT = 4;

/**
 * Claims up to `SUPERSEDED_CLAIM_LIMIT` due rows for one sweeper, at most
 * `SUPERSEDED_CLAIM_DRAFT_LIMIT` of them one draft's, and pushes each one's next check in the same statement, so a concurrent sweeper skips
 * the locked rows and, once this commits, finds them not due. An open row
 * moves along the backoff schedule. A row on its last check (void, or open past
 * the schedule) is due again in `SUPERSEDED_RECHECK_MS`, so a read that fails is
 * retried; `settleSupersededPlan` clears it once a read succeeds.
 */
export async function claimSupersededPlans(social: ModuleTransaction<"social">): Promise<SupersededPlanRow[]> {
  const { rows } = await social.write<RawSupersededRow>(SUPERSEDED, `UPDATE ${SUPERSEDED} s
    SET next_check_at = CASE WHEN s.outcome = 'void' THEN now() + interval '${SUPERSEDED_RECHECK_MS} milliseconds'
      ${BACKOFF_SQL} ELSE now() + interval '${SUPERSEDED_RECHECK_MS} milliseconds' END
    WHERE s.digest IN (
      SELECT c.digest FROM ${SUPERSEDED} c JOIN (
        SELECT digest, row_number() OVER (PARTITION BY draft_id ORDER BY next_check_at, digest) AS turn
        FROM ${SUPERSEDED} WHERE next_check_at < now()
      ) due ON due.digest = c.digest
      WHERE due.turn <= ${SUPERSEDED_CLAIM_DRAFT_LIMIT} AND c.next_check_at < now()
      ORDER BY c.next_check_at, c.digest LIMIT ${SUPERSEDED_CLAIM_LIMIT} FOR UPDATE OF c SKIP LOCKED
    )
    RETURNING ${SUPERSEDED_COLUMNS("s")}`);
  return rows.map(toSupersededRow);
}

/**
 * Voids open `create_launch` rows whose draft is already published: its ticket
 * is spent, so none of them can launch again. One of them may be the creation
 * that did land (recorded through `/published`), so each is due one re-check at
 * once, where landed wins over void. Answers how many it voided.
 */
export async function voidPublishedCreations(social: ModuleTransaction<"social">): Promise<number> {
  const { rowCount } = await social.write(SUPERSEDED, `UPDATE ${SUPERSEDED} s
    SET outcome = 'void', settled_at = clock_timestamp(), next_check_at = clock_timestamp()
    WHERE s.digest IN (
      SELECT o.digest FROM ${SUPERSEDED} o JOIN ${TABLE} d ON d.draft_id = o.draft_id AND d.account_id = o.account_id
      WHERE o.outcome = 'open' AND o.step = 'create_launch' AND d.published_launch_id IS NOT NULL
      LIMIT 100 FOR UPDATE OF o SKIP LOCKED
    )`);
  return rowCount ?? 0;
}

/** Stores the fence derived from a backfilled row's draft bytes, so later checks need not read the draft. */
export async function saveSupersededFence(social: ModuleTransaction<"social">, digest: string, fence: PlanFence): Promise<void> {
  await social.write(SUPERSEDED, `UPDATE ${SUPERSEDED} SET fence = $2::jsonb WHERE digest = $1 AND fence IS NULL`, [digest, JSON.stringify(fence)]);
}

export type SupersededSettlement = "landed" | "void" | "open";

/**
 * Applies a verdict to a row read as `row.outcome`; a row that changed since is
 * left alone. Landed wins over void (a re-check can still find it executed). A
 * fence proof voids an open row with one confirming re-check; a failure needs
 * none. Any other verdict ends a last check: a void row's re-check, or an open
 * row past the backoff schedule, is not read again. Answers the row's outcome
 * after this.
 */
export async function settleSupersededPlan(social: ModuleTransaction<"social">, row: SupersededPlanRow, verdict: SupersededVerdict): Promise<SupersededSettlement> {
  if (verdict.status === "landed") {
    const { rowCount } = await social.write(SUPERSEDED, `UPDATE ${SUPERSEDED}
      SET outcome = 'landed', landed = $3::jsonb, settled_at = COALESCE(settled_at, clock_timestamp()),
        checked_at = clock_timestamp(), next_check_at = NULL
      WHERE digest = $1 AND outcome = $2`, [row.digest, row.outcome, JSON.stringify(verdict.landed)]);
    return rowCount ? "landed" : row.outcome === "open" ? "open" : "void";
  }
  if (row.outcome === "open" && (verdict.status === "failed" || verdict.status === "dead")) {
    const recheck = verdict.status === "dead" ? `clock_timestamp() + interval '${SUPERSEDED_RECHECK_MS} milliseconds'` : "NULL";
    const { rowCount } = await social.write(SUPERSEDED, `UPDATE ${SUPERSEDED}
      SET outcome = 'void', settled_at = clock_timestamp(), checked_at = clock_timestamp(), next_check_at = ${recheck}
      WHERE digest = $1 AND outcome = 'open'`, [row.digest]);
    if (rowCount) await pruneSupersededPlans(social, row.draftId, row.step);
    return rowCount ? "void" : "open";
  }
  await social.write(SUPERSEDED, `UPDATE ${SUPERSEDED} SET checked_at = clock_timestamp(),
      next_check_at = CASE WHEN outcome = 'open' AND superseded_at > now() - interval '${SUPERSEDED_SCHEDULE_MS} milliseconds' THEN next_check_at END
    WHERE digest = $1 AND outcome = $2`, [row.digest, row.outcome]);
  return row.outcome === "open" ? "open" : "void";
}
