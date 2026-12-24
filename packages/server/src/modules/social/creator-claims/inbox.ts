import { liveOriginSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { normalizeStructTag } from "@mysten/sui/utils";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { CreatorInbox } from "@blast/core/modules/social/contracts/creator-claims.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { confirmsLaunch, type IndexedCreation } from "../launch/details.ts";
import type { CreatorCapsChain } from "./chain.ts";

/** Each X assignment has its own commitment. The stored subject limits discovery only.
 * Recheck the live Privy link and launch before disclosing an assignment. The normal
 * claim path independently checks the recipient again before building anything. */
const PAGE = 4;
// Keep the finalized and interrupted branches separate to use the partial indexes in 0182 and 0173.
const MATCHING = `WITH viewer AS (
    SELECT CASE WHEN a.profile_id IS NULL THEN a.x_subject ELSE p.x_subject END AS subject
    FROM social_accounts a LEFT JOIN mission_control_profiles p ON p.profile_id = a.profile_id
    WHERE a.account_id = $1::uuid
  ), matches AS (
    SELECT d.draft_id, d.published_launch_id AS launch_id
    FROM viewer v JOIN social_launch_drafts d ON d.creator_x_subject = v.subject
    JOIN chain_read_v1.coins c ON c.coin_type = d.coin_type
    JOIN chain_read_v1.pools curve ON curve.pool_key = 'blast_curve:' || d.published_launch_id AND curve.coin_type = c.coin_type
    WHERE ${liveOriginSql("curve.coin_type", "curve.quote_type")} AND d.published_launch_id IS NOT NULL AND d.creator_x_subject IS NOT NULL AND c.creator IS NULL
    UNION ALL
    SELECT d.draft_id, split_part(curve.pool_key, ':', 2)
    FROM viewer v JOIN social_launch_drafts d ON d.creator_x_subject = v.subject
    JOIN chain_read_v1.coins c ON c.coin_type = d.coin_type
    JOIN chain_read_v1.pools curve ON curve.coin_type = c.coin_type AND curve.venue = 'blast_curve'
    WHERE ${liveOriginSql("curve.coin_type", "curve.quote_type")} AND d.published_launch_id IS NULL AND d.creator_x_commitment IS NOT NULL
      AND c.creator IS NULL AND curve.pool_key ~ '^blast_curve:0x[0-9a-f]{64}$'
      AND d.publication #>> '{steps,create_launch,digest}' IS NOT NULL
  )`;
const HAS_ASSIGNMENT = `SELECT 1 FROM (${MATCHING} SELECT 1 FROM matches LIMIT 1) AS candidates`;
const CANDIDATES = `SELECT * FROM (${MATCHING}, page AS (
    SELECT * FROM matches WHERE ($2::text IS NULL OR launch_id < $2)
    ORDER BY launch_id DESC LIMIT ${PAGE + 1}
  )
  SELECT page.launch_id, d.creator_x_subject, d.creator_x_commitment, d.coin_type,
    d.body->>'symbol' AS symbol, d.logo_url, d.published_launch_id IS NULL AS interrupted,
    CASE WHEN receipt.success THEN jsonb_build_object(
      'package_id', d.publication #>> '{steps,create_launch,plan,launchpad_original_package_id}',
      'coin_type', pool.coin_type, 'events', receipt.events) END AS creation
  FROM page JOIN social_launch_drafts d USING (draft_id)
  LEFT JOIN chain_read_v1.pools pool ON d.published_launch_id IS NULL
    AND pool.pool_key = 'blast_curve:' || page.launch_id AND pool.coin_type = d.coin_type
  LEFT JOIN chain_read_v1.transaction_evidence receipt
    ON receipt.digest = d.publication #>> '{steps,create_launch,digest}'
    AND receipt.checkpoint = pool.created_checkpoint AND receipt.success
  ) AS candidates ORDER BY launch_id DESC`;
assertChainReadThroughViews(HAS_ASSIGNMENT);
assertChainReadThroughViews(CANDIDATES);

export async function hasCreatorAssignment(db: ReadableDatabase, accountId: string): Promise<boolean> {
  return (await db.read(HAS_ASSIGNMENT, [accountId])).rows.length > 0;
}

type Candidate = {
  launch_id: string; interrupted: boolean; creation: IndexedCreation | null; creator_x_subject: string; creator_x_commitment: Buffer;
  coin_type: string; symbol: string | null; logo_url: string | null;
};

export async function assignedCreatorCaps(db: ReadableDatabase, accountId: string, before: string | null,
  verify: () => Promise<{ subject: string | null; chain: CreatorCapsChain }>, signal: AbortSignal,
): Promise<Pick<CreatorInbox, "assigned" | "next">> {
  const { rows } = await db.read<Candidate>(CANDIDATES, [accountId, before]);
  const assigned: CreatorInbox["assigned"] = [];
  if (!rows.length) return { assigned, next: null };
  const { subject, chain } = await verify();
  if (!subject || rows.some(row => row.creator_x_subject !== subject)) return { assigned, next: null };
  for (const row of rows.slice(0, PAGE)) {
    if (signal.aborted) throw new SocialRouteError("service_unavailable");
    if (row.interrupted && (!row.creation || !confirmsLaunch(row.creation, row.launch_id))) continue;
    const launch = await chain.launch(row.launch_id);
    const recipient = launch?.creatorRecipient;
    if (!launch || launch.objectId !== row.launch_id || recipient?.kind !== "account"
      || !row.creator_x_commitment.equals(recipient.accountCommitment)
      || normalizeStructTag(launch.memeType) !== normalizeStructTag(row.coin_type)) continue;
    assigned.push({ launchId: row.launch_id, coin: row.coin_type, symbol: row.symbol,
      iconUrl: row.logo_url?.startsWith("https://") ? row.logo_url : null });
  }
  return { assigned, next: rows.length > PAGE ? rows[PAGE - 1]!.launch_id : null };
}
