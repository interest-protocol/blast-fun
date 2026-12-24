import type { Pool } from "pg";

import { autocommitRead } from "@blast/core/modules/database/transaction.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { recordsCommit, type SponsorIntent } from "@blast/core/modules/sponsor/intents.ts";
import type { SponsorTransactionLookup } from "./chain.ts";

/** A payment not on chain this long after its sponsored bytes ran out never will be: they are sent before that, or not at all. */
export const PAYMENT_SETTLES_WITHIN_MS = 10 * 60_000;
/** The longest one question to Sui about an earlier buy may take. */
const EARLIER_BUY_TIMEOUT_MS = 2_000;

/** The digests of this wallet's buys of a sale that were sent, have no answer yet and may still land. */
export type UnansweredBuys = (sender: string, presaleId: string, now: Date) => Promise<readonly string[]>;

export async function readUnansweredBuys(pool: Pool, ...[sender, presaleId, now]: Parameters<UnansweredBuys>): ReturnType<UnansweredBuys> {
  const { rows } = await autocommitRead<{ digest: string }>(
    pool,
    "presale-sponsor",
    `SELECT digest FROM presale_sponsor_reservations
     WHERE sender = $1 AND presale_id = $2 AND intent = 'commit'
       AND state IN ('submitted', 'unconfirmed') AND expires_at > $3`,
    [sender, presaleId, new Date(now.getTime() - PAYMENT_SETTLES_WITHIN_MS)],
    { label: "presale.sponsor_unanswered_buys" },
  );
  return rows.map((row) => row.digest);
}

/**
 * Nobody pays for a sale twice because an answer got lost: while this wallet's last buy of the same sale may still
 * land, a second one is refused, before its bytes are handed out and again before they are sent (a second tab may hold
 * some). Sui is asked first, so a buy it already has holds nobody back. Without `transactions` any such buy does.
 */
export async function requireAnsweredBuys(
  { unansweredBuys, transactions }: Readonly<{ unansweredBuys: UnansweredBuys; transactions?: SponsorTransactionLookup }>,
  { intent, presaleId, sender }: Readonly<{ intent: SponsorIntent; presaleId: string | null; sender: string }>,
  now: Date,
): Promise<void> {
  if (!recordsCommit(intent) || presaleId === null) return;
  const digests = await unansweredBuys(sender, presaleId, now);
  const answers = await Promise.all(digests.map((digest) =>
    transactions?.effects(digest, { signal: AbortSignal.timeout(EARLIER_BUY_TIMEOUT_MS) }).catch(() => null)));
  if (answers.some((effects) => !effects)) throw new PresaleRouteError("payment_pending");
}
