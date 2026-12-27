import type { SocialWorkerStep } from "#workers/modules/social/worker/steps.ts";

/** One erasure touches many tables, so each pass commits one and holds no locks for the next. */
const BATCH = 1;

/**
 * Erases accounts whose week is over (migration 0241). The database function decides what is due and what goes, so the
 * worker's role can erase nothing else. READ COMMITTED, because the callsign triggers refuse anything stricter.
 */
export const accountDeletionStep: SocialWorkerStep = Object.freeze({
  name: "erase-accounts",
  pipeline: null,
  isolationLevel: "READ COMMITTED",
  async run(tx) {
    const { rows } = await tx.write<{ erased: number }>("public.social_erase_due_accounts", "SELECT public.social_erase_due_accounts($1) AS erased", [BATCH]);
    return { accounts_erased: rows[0]!.erased };
  },
  /** An account still here a day after it fell due: the promise made to its owner is broken. */
  async health(db) {
    const { rows: [late] } = await db.read<{ accounts: number; error: string | null }>(`
      SELECT count(*)::int AS accounts, min(last_error) AS error FROM social_account_deletions
      WHERE erased_at IS NULL AND erase_after < now() - interval '1 day'`);
    return late!.accounts > 0 ? { accounts: late!.accounts, error: late!.error } : null;
  },
});
