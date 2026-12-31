import { SEND_SETTLES_WITHIN_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import { autocommitRead } from "@blast/core/modules/database/transaction.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { recordsCommit, type SponsorIntent } from "@blast/core/modules/sponsor/intents.ts";
import type { Pool, QueryResultRow } from "pg";

import type { SponsorTransactionLookup } from "./chain.ts";

/** How long after its sponsored bytes ran out a missing payment holds back the next. Sui could still run it for a day or two, which is longer than a sale can make its buyer wait. */
export const PAYMENT_SETTLES_WITHIN_MS = SEND_SETTLES_WITHIN_MS;
/** The longest one question to Sui about an earlier buy may take. */
const EARLIER_BUY_TIMEOUT_MS = 2_000;

export type UnansweredBuy = Readonly<{ digest: string; expiresAt: Date }>;

export type UnansweredBuysStore = Readonly<{
  /** This wallet's buys of a sale that were sent, have no answer yet and may still land. */
  unansweredBuys(sender: string, presaleId: string, now: Date): Promise<readonly UnansweredBuy[]>;
}>;

type ReadRows = <Row extends QueryResultRow>(text: string, values: unknown[]) => Promise<Readonly<{ rows: Row[] }>>;

export function readUnansweredBuys(pool: Pool, sender: string, presaleId: string, now: Date): Promise<readonly UnansweredBuy[]> {
  return unansweredBuysIn(
    (text, values) => autocommitRead(pool, "presale-sponsor", text, values, { label: "presale.sponsor_unanswered_buys" }),
    sender, presaleId, now,
  );
}

/** The same read inside a transaction. */
export async function unansweredBuysIn(read: ReadRows, sender: string, presaleId: string, now: Date): Promise<readonly UnansweredBuy[]> {
  const { rows } = await read<{ digest: string; expires_at: Date }>(
    `SELECT digest, expires_at FROM presale_sponsor_reservations
     WHERE sender = $1 AND presale_id = $2 AND intent = 'commit'
       AND state IN ('submitted', 'unconfirmed') AND expires_at > $3`,
    [sender, presaleId, new Date(now.getTime() - PAYMENT_SETTLES_WITHIN_MS)],
  );
  return rows.map((row) => ({ digest: row.digest, expiresAt: row.expires_at }));
}

/** Refuses while one of `buys` is not among the `answered`, and says when the last of them can no longer land. */
export function refuseWhileUnanswered(buys: readonly UnansweredBuy[], answered: readonly string[], now: Date): void {
  const open = buys.filter((buy) => !answered.includes(buy.digest));
  if (open.length === 0) return;
  const until = Math.max(...open.map((buy) => buy.expiresAt.getTime())) + PAYMENT_SETTLES_WITHIN_MS;
  throw new PresaleRouteError("payment_pending", { retryAfterSeconds: Math.max(1, Math.ceil((until - now.getTime()) / 1_000)) });
}

/** A presale buy about to be sent, and the digests that do not hold it back: its own, and those Sui answered for. */
export type AnsweredBuy = Readonly<{ sender: string; presaleId: string; answered: readonly string[] }>;

/**
 * Nobody pays for a sale twice because an answer got lost: while this wallet's last buy of the same sale may still
 * land, a second one is refused, before its bytes are handed out and again before they are sent (a second tab may hold
 * some). Sui is asked first, so a buy it already has holds nobody back. Without `transactions` any such buy does.
 * Undefined for anything that is no presale buy.
 */
export async function requireAnsweredBuys(
  store: UnansweredBuysStore,
  transactions: SponsorTransactionLookup | undefined,
  { intent, presaleId, sender, digest }: Readonly<{ intent: SponsorIntent; presaleId: string | null; sender: string; digest?: string }>,
  now: Date,
): Promise<AnsweredBuy | undefined> {
  if (!recordsCommit(intent) || presaleId === null) return undefined;
  const answered = digest === undefined ? [] : [digest];
  const buys = await store.unansweredBuys(sender, presaleId, now);
  await Promise.all(buys.filter((buy) => buy.digest !== digest).map(async (buy) => {
    const effects = await transactions?.effects(buy.digest, { signal: AbortSignal.timeout(EARLIER_BUY_TIMEOUT_MS) }).catch(() => null);
    if (effects) answered.push(buy.digest);
  }));
  refuseWhileUnanswered(buys, answered, now);
  return { sender, presaleId, answered };
}
