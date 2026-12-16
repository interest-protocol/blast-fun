import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { autocommitRead, autocommitWrite, type ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import {
  SOCIAL_WALLET_SESSION_IDLE_MS,
  SOCIAL_WALLET_SESSION_TTL_MS,
} from "../contracts/wallet-sign-in.ts";

export { clearedWalletSessionCookies, readWalletSessionToken, walletSessionCookies } from "./session-cookies.ts";

type Social = ModuleTransaction<"social">;

/** A live session records its use at most this often (one write per page load at most). */
const TOUCH_INTERVAL_MS = 10 * 60_000;
/** Expired rows a new session sweeps, oldest first. */
const SWEEP_BATCH = 100;

/** A fresh session token: 256 random bits, base64url (43 characters). */
export function createWalletSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** The token as stored: its SHA-256, lowercase hex. The token itself is never stored or logged. */
export function walletSessionTokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export type WalletSession = Readonly<{ sessionId: string; address: string; expiresAt: Date }>;

/** Recheck revocation of an authenticated session in the same snapshot as account ownership. */
export const WALLET_SESSION_ACTIVE_SQL = `(
  $2::uuid IS NULL OR EXISTS (
    SELECT 1 FROM social_wallet_sessions
    WHERE session_id = $2 AND wallet_address = $1 AND revoked_at IS NULL
  )
)`;

/**
 * Stores a new session and sweeps a batch of expired rows. A wallet sign-in
 * passes the challenge it consumed, so a challenge makes at most one session
 * (`challenge_id` UNIQUE); a linked wallet opened from a Privy session
 * (`POST /api/social/me/wallets/session`) consumed none and passes a fresh
 * random id. Answers the session; the caller sets the cookie.
 */
export async function createWalletSession(
  social: Social,
  input: Readonly<{ token: string; address: string; challengeId: string; now: Date; sessionId?: string; previousToken?: string | null }>,
): Promise<WalletSession> {
  // Revoke only the cookie being replaced, in the same transaction as the insert.
  // A refused proof or failed insert leaves the original browser session intact.
  if (input.previousToken) await revokeWalletSession(social, input.previousToken, input.now);
  const sessionId = input.sessionId ?? randomUUID();
  const expiresAt = new Date(input.now.getTime() + SOCIAL_WALLET_SESSION_TTL_MS);
  await social.write(
    "social_wallet_sessions",
    `DELETE FROM social_wallet_sessions
     WHERE session_id IN (
       SELECT session_id FROM social_wallet_sessions WHERE expires_at <= $1 ORDER BY expires_at LIMIT ${SWEEP_BATCH}
     )`,
    [input.now],
  );
  await social.write(
    "social_wallet_sessions",
    `INSERT INTO social_wallet_sessions (
       session_id, token_hash, wallet_address, challenge_id, created_at, expires_at, last_used_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $5)`,
    [sessionId, walletSessionTokenHash(input.token), input.address, input.challengeId, input.now, expiresAt],
  );
  return { sessionId, address: input.address, expiresAt };
}

/**
 * The live session a token names, or null: unknown, revoked, past its 30
 * days, or idle for 7. A live session older than ten minutes since its last
 * use records this use (which keeps it from going idle).
 */
export async function liveWalletSession(pool: Pool, token: string, now: Date): Promise<WalletSession | null> {
  const { rows } = await autocommitRead<{ session_id: string; wallet_address: string; expires_at: Date; last_used_at: Date }>(
    pool, "social",
    `SELECT session_id, wallet_address, expires_at, last_used_at
     FROM social_wallet_sessions
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > $2 AND last_used_at > $3`,
    [walletSessionTokenHash(token), now, new Date(now.getTime() - SOCIAL_WALLET_SESSION_IDLE_MS)],
    { label: "social.wallet_session", prepare: true },
  );
  const row = rows[0];
  if (!row) return null;
  if (now.getTime() - row.last_used_at.getTime() >= TOUCH_INTERVAL_MS) {
    // Revalidate in the write itself: a concurrent revocation or expiry must not be revived.
    const touched = await autocommitWrite(
      pool, "social", "social_wallet_sessions",
      `UPDATE social_wallet_sessions SET last_used_at = GREATEST(last_used_at, $2)
       WHERE session_id = $1 AND revoked_at IS NULL AND expires_at > $2 AND last_used_at > $3
       RETURNING session_id`,
      [row.session_id, now, new Date(now.getTime() - SOCIAL_WALLET_SESSION_IDLE_MS)],
    );
    if (touched.rowCount !== 1) return null;
  }
  return { sessionId: row.session_id, address: row.wallet_address, expiresAt: row.expires_at };
}

/** Revokes the session a token names; false when there was no live one. */
export async function revokeWalletSession(social: Social, token: string, now: Date): Promise<boolean> {
  const result = await social.write(
    "social_wallet_sessions",
    "UPDATE social_wallet_sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL RETURNING session_id",
    [walletSessionTokenHash(token), now],
  );
  return result.rowCount === 1;
}
