import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AccountDeletion } from "@blast/core/modules/social/contracts/account-deletion.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

type Social = ModuleTransaction<"social">;

export type KeptDeletion = Readonly<{ accountId: string; member: boolean; erased: boolean; eraseAtMs: number }>;

/** The account a Privy user signs in to, closed or not: a Season Zero member's through their profile, as sign-in finds it. */
const ACCOUNT_ID_BY_DID = `
  SELECT CASE WHEN member.profile_id IS NOT NULL
    THEN (SELECT account_id FROM social_accounts WHERE profile_id = member.profile_id)
    ELSE (SELECT account_id FROM social_accounts WHERE privy_did = $1) END
  FROM (SELECT 1) one
  LEFT JOIN mission_control_account_identities member ON member.provider = 'privy' AND member.provider_subject = $1`;

/** The caller's deletion, waiting or done. A closed account does not resolve, so it is found by the sign-in. */
export async function deletionOf(db: ReadableDatabase, did: string): Promise<KeptDeletion | null> {
  const { rows } = await db.read<{ account_id: string; member: boolean; erased: boolean; erase_at_ms: string }>(`
    SELECT d.account_id, a.profile_id IS NOT NULL AS member, d.erased_at IS NOT NULL AS erased,
      floor(extract(epoch FROM d.erase_after) * 1000)::bigint AS erase_at_ms
    FROM social_account_deletions d JOIN social_accounts a ON a.account_id = d.account_id
    WHERE d.account_id = (${ACCOUNT_ID_BY_DID})`, [did]);
  const row = rows[0];
  return row ? { accountId: row.account_id, member: row.member, erased: row.erased, eraseAtMs: Number(row.erase_at_ms) } : null;
}

export function deletionBody(deletion: KeptDeletion | null, waiting: readonly string[] | null): AccountDeletion {
  if (!deletion) return waiting ? { status: "waiting", order_ids: [...waiting] } : { status: "none" };
  return deletion.erased ? { status: "erased" } : { status: "scheduled", erase_at_ms: deletion.eraseAtMs };
}

/**
 * Money still on its way: a trade the person may still send, or one sent a moment ago. The age limits are there because
 * a withdrawal that was recorded but never sent stays `submitted` for good, and must not stop a deletion for good.
 */
const MONEY_MOVING = `
  SELECT EXISTS (SELECT 1 FROM social_swap_intents WHERE account_id = $1 AND state = 'built'
      AND expires_at_ms > extract(epoch FROM now()) * 1000)
    OR EXISTS (SELECT 1 FROM social_coin_transfers WHERE account_id = $1 AND status IN ('pending', 'submitted')
      AND created_at > now() - interval '1 hour')
    OR EXISTS (SELECT 1 FROM social_transactions WHERE account_id = $1 AND state = 'submitted'
      AND created_at_ms > extract(epoch FROM now() - interval '1 hour') * 1000)
    OR EXISTS (SELECT 1 FROM social_bridge_withdrawals WHERE account_id = $1
      AND ((state = 'built' AND expires_at_ms > extract(epoch FROM now()) * 1000)
        OR (state = 'burned' AND burned_at_ms > extract(epoch FROM now() - interval '1 day') * 1000))) AS moving`;

/** Orders of the app that a chain has not ended yet. */
const OPEN_ORDERS = "SELECT order_id FROM social_app_orders WHERE account_id = $1 AND open ORDER BY created_at";

/**
 * The person's wish to go. An open order can take hours to come back, so the deletion waits for it and then starts by
 * itself (`startWaitingDeletions`); until then no new order can be made.
 */
export async function requestDeletion(social: Social, accountId: string): Promise<void> {
  const { rows } = await social.read("SELECT 1 FROM social_accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE", [accountId]);
  if (rows.length === 0) return;
  const { rows: open } = await social.read(OPEN_ORDERS, [accountId]);
  if (open.length === 0) return startDeletion(social, accountId);
  await social.write("social_account_deletion_waits", "INSERT INTO social_account_deletion_waits (account_id) VALUES ($1) ON CONFLICT DO NOTHING", [accountId]);
}

/** The orders a requested deletion waits for, or null when none is waiting. */
export async function waitingFor(db: ReadableDatabase, accountId: string): Promise<readonly string[] | null> {
  const { rows } = await db.read<{ order_id: string | null }>(`
    SELECT o.order_id FROM social_account_deletion_waits w LEFT JOIN social_app_orders o ON o.account_id = w.account_id AND o.open
    WHERE w.account_id = $1 ORDER BY o.created_at`, [accountId]);
  return rows.length === 0 ? null : rows.flatMap((row) => row.order_id ?? []);
}

/** Starts the deletions whose last order ended. One that other money still holds back is tried again on the next pass. */
export async function startWaitingDeletions(
  db: ReadableDatabase, transaction: (operation: (social: Social) => Promise<void>) => Promise<void>,
): Promise<void> {
  const { rows } = await db.read<{ account_id: string }>(`
    SELECT account_id FROM social_account_deletion_waits w
    WHERE NOT EXISTS (SELECT 1 FROM social_app_orders o WHERE o.account_id = w.account_id AND o.open) ORDER BY requested_at LIMIT 20`);
  for (const { account_id: accountId } of rows) {
    await transaction(async (social) => {
      // Stopped a moment ago when there is nothing to delete.
      const { rowCount } = await social.write("social_account_deletion_waits", "DELETE FROM social_account_deletion_waits WHERE account_id = $1", [accountId]);
      if (rowCount === 1) await startDeletion(social, accountId);
    }).catch((error: unknown) => {
      if (!(error instanceof SocialRouteError && error.code === "deletion_money_moving")) throw error;
    });
  }
}

/** Hides the account at once and starts its week. The Telegram bot loses its link, and with it its right to sign. */
export async function startDeletion(social: Social, accountId: string): Promise<void> {
  const { rows } = await social.read("SELECT 1 FROM social_accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE", [accountId]);
  // A second tap waited for the first one, which closed the account.
  if (rows.length === 0) return;
  const { rows: [money] } = await social.read<{ moving: boolean }>(MONEY_MOVING, [accountId]);
  if (money!.moving) throw new SocialRouteError("deletion_money_moving");
  await social.write("social_account_deletions", `
    INSERT INTO social_account_deletions (account_id, privacy, sharing_since, portfolio_public, sui_address)
    SELECT account_id, privacy, sharing_since, portfolio_public, sui_address FROM social_accounts WHERE account_id = $1`, [accountId]);
  await social.write("social_accounts", `
    UPDATE social_accounts SET deleted_at = now(), sui_address = NULL, privacy = 'private', sharing_since = NULL, portfolio_public = false
    WHERE account_id = $1`, [accountId]);
  await social.write("social_telegram_links", "DELETE FROM social_telegram_links WHERE account_id = $1", [accountId]);
}

/** Puts the account back as it was, unless it was erased first. The Telegram link does not come back. */
export async function stopDeletion(social: Social, accountId: string): Promise<boolean> {
  const { rows: [row] } = await social.write<{ privacy: string; sharing_since: Date | null; portfolio_public: boolean; sui_address: string | null }>(
    "social_account_deletions",
    `DELETE FROM social_account_deletions WHERE account_id = $1 AND erased_at IS NULL
     RETURNING privacy, sharing_since, portfolio_public, sui_address`, [accountId]);
  if (!row) return false;
  await social.write("social_accounts", `
    UPDATE social_accounts SET deleted_at = NULL, privacy = $2, sharing_since = $3, portfolio_public = $4, sui_address = $5
    WHERE account_id = $1`, [accountId, row.privacy, row.sharing_since, row.portfolio_public, row.sui_address]);
  return true;
}

/**
 * The person signed in again and makes an account: the same row, blank, so its wallet and whatever is still owed to it
 * (creator fees, referral income) are theirs again. Runs at READ COMMITTED, as every callsign change must.
 */
export async function reviveErasedAccount(
  social: Social,
  deletion: KeptDeletion,
  account: Readonly<{
    callsign: string;
    displayName: string;
    x: Readonly<{ xSubject: string; handle: string | null; displayName: string | null; avatarUrl: string | null }> | null;
  }>,
): Promise<void> {
  const removed = await social.write("social_account_deletions",
    "DELETE FROM social_account_deletions WHERE account_id = $1 AND erased_at IS NOT NULL", [deletion.accountId]);
  if (removed.rowCount !== 1) throw new SocialRouteError("account_exists");
  // A member's X account is on their Season Zero profile, which kept it.
  const x = deletion.member ? null : account.x;
  await social.write("social_accounts", `
    UPDATE social_accounts SET deleted_at = NULL, callsign = $2, display_name = $3, x_subject = $4, x_handle = $5,
      x_display_name = $6, x_avatar_url = $7, privacy = DEFAULT, sharing_since = DEFAULT, portfolio_public = DEFAULT
    WHERE account_id = $1`,
    [deletion.accountId, account.callsign, account.displayName, x?.xSubject ?? null, x?.handle ?? null, x?.displayName ?? null, x?.avatarUrl ?? null]);
}
