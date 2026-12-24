import type { Pool } from "pg";
import {
  type ModuleTransaction,
  withTransaction,
} from "@blast/core/modules/database/transaction.ts";
import { telegramWalletMemberSql } from "../membership.ts";
import type { TelegramLink } from "../store.ts";

export type Social = ModuleTransaction<"social">;
export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const MEMBER = telegramWalletMemberSql("l.account_id", "l.address");
export const CURRENT = `l.bot_id = $1 AND l.account_id = $2 AND l.telegram_id = $3
  AND l.grant_id = $4 AND l.address = $5 AND ${MEMBER}`;
export const LINK = `jsonb_build_object('accountId', l.account_id, 'address', l.address,
  'telegramId', l.telegram_id, 'grantId', l.grant_id,
  'linkedAtMs', floor(extract(epoch FROM l.linked_at) * 1000))`;
export const RULE = `r.body || jsonb_build_object('id', r.id, 'state', r.state,
  'createdAt', floor(extract(epoch FROM r.effective_at) * 1000))`;

// Only one outstanding paper tick may exist. Its completion either creates
// the next tick, closes the rule or leaves a missed limit ready to match.
export const LISTENING = `r.state = 'active' AND r.body #>> '{condition,kind}' <> 'timer'
  AND (r.body #>> '{action,kind}' = 'notify' OR NOT EXISTS (
    SELECT 1 FROM social_telegram_signal_jobs j WHERE j.rule_id = r.id AND j.finished_at IS NULL
  ))`;

export function grants(pool: Pool, botId: string) {
  function keys(link: TelegramLink) {
    return [botId, link.accountId, link.telegramId, link.grantId, link.address];
  }

  // This lock serializes cap checks and all state transitions with revocation.
  // Never wait on external services inside the transaction.
  function locked<T>(link: TelegramLink, denied: T, run: (db: Social) => Promise<T>) {
    return withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const live = await db.read(
        `SELECT 1 FROM social_telegram_links l WHERE ${CURRENT} FOR UPDATE OF l`,
        keys(link),
      );
      return live.rowCount ? run(db) : denied;
    });
  }
  return { keys, locked, botId };
}
