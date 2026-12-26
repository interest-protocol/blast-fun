import { DatabaseError, type Pool } from "pg";

import { compareExact, exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import {
  autocommitRead,
  autocommitWrite,
  type ModuleTransaction,
} from "@blast/core/modules/database/transaction.ts";
import type { Order, OrderInput } from "../manual-store.ts";
import { validCheckpoint, type Outcome, type Receipt } from "../execution-receipt.ts";
import type { TelegramLink } from "../store.ts";
import { VERIFIED } from "../wallet/projection.ts";

export interface OrderStore {
  create(link: TelegramLink, input: OrderInput, requestId: string): Promise<Order | null>;
  get(link: TelegramLink, id: string): Promise<Order | null>;
  claim(link: TelegramLink, id: string): Promise<Order | null>;
  reviewPaper(link: TelegramLink, id: string, expected?: "open" | "reviewed"): Promise<boolean>;
  claimPaper(link: TelegramLink, id: string): Promise<Order | null>;
  finishPaper(
    link: TelegramLink,
    id: string,
    status: "simulated" | "failed",
    simulation?: Order["simulation"],
  ): Promise<boolean>;
  canSubmit(link: TelegramLink, order: Order, digest?: string): Promise<boolean>;
  persist(link: TelegramLink, order: Order, digest: string): Promise<boolean>;
  cancel(link: TelegramLink, id: string): Promise<boolean>;
  failSigning(id: string): Promise<boolean>;
  settle(order: Order, proof: Outcome, notify?: boolean): Promise<boolean>;
  recent(link: TelegramLink): Promise<Order[]>;
  pending(afterId?: string, limit?: number): Promise<Order[]>;
}

type Access = {
  botId: string;
  current: string;
  keys(link: TelegramLink): string[];
  withGrant<T>(
    link: TelegramLink,
    denied: T,
    run: (db: ModuleTransaction<"social">) => Promise<T>,
  ): Promise<T>;
};
type Row = { receipt: Order };
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const DIGEST = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TABLE = "social_telegram_orders";
const INPUT = `jsonb_strip_nulls(jsonb_build_object(
  'mode',o.mode, 'walletId',o.wallet_id, 'walletAddress',o.wallet_address, 'side',o.side,
  'launchId',o.launch_id, 'coinType',o.coin_type, 'symbol',o.symbol, 'amount',o.amount,
  'minimum',o.minimum, 'output',o.output, 'slippageBps',o.slippage_bps, 'limitPrice',o.limit_price))`;
const ORDER = `(${INPUT} || jsonb_build_object('id',o.id, 'status',o.status, 'digest',o.digest,
  'expiresAtMs',floor(extract(epoch FROM o.expires_at) * 1000))
  || CASE WHEN o.status='simulated' THEN jsonb_build_object('simulation',
       jsonb_build_object('output',o.simulation_output,'checkpoint',o.simulation_checkpoint))
     WHEN o.status='confirmed' AND to_jsonb(o)->>'settled_checkpoint' IS NOT NULL THEN
       jsonb_build_object('settlement',jsonb_build_object(
         'output',to_jsonb(o)->>'settled_output','checkpoint',to_jsonb(o)->>'settled_checkpoint',
         'eventIndex',to_jsonb(o)->'settled_event_index'))
     ELSE '{}'::jsonb END)`;
const SAME_GRANT = `o.bot_id = l.bot_id AND o.account_id = l.account_id AND o.grant_id = l.grant_id
  AND o.telegram_id = l.telegram_id`;
// The grant lock serializes paper transitions with projection replacement.
// Fetching a card may see an expired check so confirmation can close it as
// failed. Every positive transition also requires a fresh check at the write.
const FRESH = `p.verified_at <= clock_timestamp()
  AND p.verified_at > clock_timestamp() - interval '5 minutes'`;
const PAPER_BINDING = `SELECT 1 FROM social_telegram_wallet_projection p
  WHERE p.grant_id = l.grant_id AND p.generation = o.paper_wallet_generation
    AND p.address = o.wallet_address AND ${VERIFIED}`;
const PAPER_ACTIVE = `EXISTS (${PAPER_BINDING} AND ${FRESH})`;
const LIVE_ACTIVE = `(o.mode = 'live' AND EXISTS (SELECT 1 FROM social_telegram_wallets w
    WHERE w.bot_id = o.bot_id AND w.account_id = o.account_id AND w.grant_id = o.grant_id
      AND w.wallet_id = o.wallet_id AND w.address = o.wallet_address AND w.activation_id = o.activation_id))`;
const ACTIVE = `((o.mode = 'paper' AND ${PAPER_ACTIVE}) OR ${LIVE_ACTIVE})`;

function validQuote(link: TelegramLink, input: OrderInput, requestId: string) {
  if (
    typeof requestId !== "string" ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId) ||
    !isSuiAddress(input.launchId) ||
    !isSuiAddress(input.walletAddress) ||
    !COIN_TYPE.test(input.coinType) ||
    input.coinType.split("::")[2] !== input.symbol ||
    !Number.isInteger(input.slippageBps) ||
    input.slippageBps < 1 ||
    input.slippageBps > 1000 ||
    (input.side !== "buy" && input.side !== "sell")
  )
    return false;
  if (input.mode === "paper") {
    if (input.walletId !== "ai-" + link.accountId || input.walletAddress === link.address)
      return false;
  } else if (
    input.mode !== "live" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(input.walletId) ||
    input.walletId.startsWith("ai-")
  )
    return false;
  if (
    input.limitPrice !== undefined &&
    (!/^[0-9]{1,20}([.][0-9]{1,38})?$/.test(input.limitPrice) || !exactDecimal(input.limitPrice)?.n)
  )
    return false;
  const [amount, minimum, output] = [input.amount, input.minimum, input.output].map((text) =>
    /^[0-9]{1,20}([.][0-9]{1,19})?$/.test(text) ? exactDecimal(text) : null,
  );
  if (!amount?.n || !minimum?.n || !output || compareExact(minimum, output) > 0) return false;
  return (
    input.side !== "buy" || (amount.scale <= 9 && compareExact(amount, { n: 1n, scale: 0 }) <= 0)
  );
}

function signing(order: Order) {
  return (
    UUID.test(order.id) &&
    order.mode === "live" &&
    order.status === "signing" &&
    order.digest === null
  );
}

function matches(order: Order, receipt: Receipt) {
  const amount = exactDecimal(receipt.amount);
  const input = exactDecimal(order.amount);
  const output = exactDecimal(receipt.output);
  const minimum = exactDecimal(order.minimum);
  return (
    receipt.side === order.side &&
    receipt.address === order.walletAddress &&
    receipt.launchId === order.launchId &&
    receipt.coinType === order.coinType &&
    amount &&
    input &&
    compareExact(amount, input) === 0 &&
    output &&
    minimum &&
    compareExact(output, minimum) >= 0 &&
    Number.isSafeInteger(receipt.eventIndex) &&
    receipt.eventIndex >= 0 &&
    receipt.eventIndex <= 2147483647
  );
}

export function createOrderStore(
  pool: Pool,
  { botId, current, keys, withGrant }: Access,
): OrderStore {
  const owned = `${current} AND ${SAME_GRANT}`;
  const unexpired = `${owned} AND o.id = $6 AND o.expires_at > clock_timestamp()`;
  const authorized = `${unexpired} AND ${ACTIVE}`;
  async function claim(link: TelegramLink, id: string, mode: Order["mode"]) {
    if (!UUID.test(id)) return null;
    const reviewed = mode === "paper" ? "reviewed" : "open";
    try {
      return await withGrant(link, null, async (db) => {
        // A crashed worker that never persisted a digest cannot submit after
        // expiry. An uncertain submission, however, must stay locked.
        await db.write(
          TABLE,
          `
          UPDATE social_telegram_orders SET status = 'failed'
          WHERE status IN ('signing','simulating') AND expires_at <= clock_timestamp()
            AND wallet_id = (SELECT wallet_id FROM social_telegram_orders
              WHERE grant_id = $1 AND id = $2 AND mode = $3 AND status = $4)`,
          [link.grantId, id, mode, reviewed],
        );
        const claimed = await db.write<Row>(
          TABLE,
          `
          UPDATE social_telegram_orders o SET status = CASE
            WHEN o.mode='live' THEN 'signing'
            WHEN ${PAPER_ACTIVE} THEN 'simulating' ELSE 'failed' END
          FROM social_telegram_links l WHERE ${unexpired} AND o.status=$8 AND o.mode = $7
            AND (o.mode='paper' OR ${LIVE_ACTIVE})
          RETURNING ${ORDER} AS receipt`,
          [...keys(link), id, mode, reviewed],
        );
        const order = claimed.rows[0]?.receipt;
        return order && order.status !== "failed" ? order : null;
      });
    } catch (error) {
      if (
        error instanceof DatabaseError &&
        error.constraint === "social_telegram_orders_inflight" &&
        error.code === "23505"
      )
        return null;
      throw error;
    }
  }

  return {
    async create(link, input, requestId) {
      if (!validQuote(link, input, requestId)) return null;
      return withGrant(link, null, async (db) => {
        const created = await db.write<Row>(
          TABLE,
          `
          INSERT INTO social_telegram_orders AS o (bot_id, account_id, telegram_id, grant_id,
            request_id, mode, wallet_id, wallet_address, activation_id, side, launch_id, symbol,
            coin_type, slippage_bps, limit_price, amount, minimum, output, paper_wallet_generation)
          SELECT l.bot_id, l.account_id, l.telegram_id, l.grant_id, $6, $7, $8, $9, w.activation_id,
            $10, $11, $12, $13, $14, $15, $16, $17, $18, p.generation
          FROM social_telegram_links l LEFT JOIN social_telegram_wallets w
            ON $7 = 'live' AND w.bot_id = l.bot_id AND w.account_id = l.account_id AND w.grant_id = l.grant_id
              AND w.wallet_id = $8 AND w.address = $9
          LEFT JOIN social_telegram_wallet_projection p
            ON $7 = 'paper' AND p.grant_id = l.grant_id AND p.address = $9
          WHERE ${current} AND (w.activation_id IS NOT NULL OR
            (p.generation IS NOT NULL AND ${VERIFIED} AND ${FRESH}))
          ON CONFLICT (grant_id, request_id) DO NOTHING RETURNING ${ORDER} AS receipt`,
          [
            ...keys(link),
            requestId,
            input.mode,
            input.walletId,
            input.walletAddress,
            input.side,
            input.launchId,
            input.symbol,
            input.coinType,
            input.slippageBps,
            input.limitPrice ?? null,
            input.amount,
            input.minimum,
            input.output,
          ],
        );
        if (created.rowCount) return created.rows[0].receipt;
        // An identical retry may recover an open review, never refresh its TTL.
        const existing = await db.read<Row>(
          `
          SELECT ${ORDER} AS receipt FROM social_telegram_orders o, social_telegram_links l
          WHERE ${owned} AND o.request_id = $6 AND ${INPUT} = $7::jsonb AND ${ACTIVE}
            AND o.expires_at > clock_timestamp() AND o.status='open'`,
          [...keys(link), requestId, input],
        );
        return existing.rows[0]?.receipt ?? null;
      });
    },

    async get(link, id) {
      if (!UUID.test(id)) return null;
      const result = await autocommitRead<Row>(
        pool,
        "social",
        `
        SELECT ${ORDER} AS receipt FROM social_telegram_orders o, social_telegram_links l
        WHERE ${unexpired} AND o.status IN ('open','reviewed')
          AND ((o.mode='paper' AND EXISTS (${PAPER_BINDING})) OR ${LIVE_ACTIVE})`,
        [...keys(link), id],
      );
      return result.rows[0]?.receipt ?? null;
    },

    claim: (link, id) => claim(link, id, "live"),
    claimPaper: (link, id) => claim(link, id, "paper"),

    async reviewPaper(link, id, expected = "open") {
      if (!UUID.test(id)) return false;
      return withGrant(link, false, async (db) => {
        if (expected === "reviewed") {
          const currentReview = await db.read(
            `SELECT 1 FROM social_telegram_orders o, social_telegram_links l
             WHERE ${authorized} AND o.mode='paper' AND o.status='reviewed'`,
            [...keys(link), id],
          );
          return currentReview.rowCount === 1;
        }
        const result = await db.write(
          TABLE,
          `
          UPDATE social_telegram_orders o SET status='reviewed' FROM social_telegram_links l
          WHERE ${authorized} AND o.mode='paper' AND o.status='open'`,
          [...keys(link), id],
        );
        return result.rowCount === 1;
      });
    },

    async finishPaper(link, id, status, simulation) {
      if (!UUID.test(id) || (status !== "simulated" && status !== "failed")) return false;
      if (status === "simulated") {
        if (
          !simulation ||
          typeof simulation.checkpoint !== "string" ||
          !/^[1-9][0-9]{0,19}$/.test(simulation.checkpoint) ||
          !/^[0-9]{1,20}([.][0-9]{1,19})?$/.test(simulation.output) ||
          !exactDecimal(simulation.output)?.n
        )
          return false;
      } else if (simulation !== undefined) return false;
      return withGrant(link, false, async (db) => {
        const result = await db.write<{ status: string }>(
          TABLE,
          `
          UPDATE social_telegram_orders target SET
            status = CASE WHEN d.accepted THEN 'simulated' ELSE 'failed' END,
            simulation_output = CASE WHEN d.accepted THEN $8 END,
            simulation_checkpoint = CASE WHEN d.accepted THEN $9 END
          FROM (
            SELECT o.id, ($7 = 'simulated' AND ${PAPER_ACTIVE}) AS accepted
            FROM social_telegram_orders o, social_telegram_links l
            WHERE ${unexpired} AND o.mode='paper' AND o.status='simulating'
              AND ($8::text IS NULL OR ($8::text)::numeric >= o.minimum::numeric)
            FOR UPDATE OF o
          ) d WHERE target.id = d.id RETURNING target.status`,
          [...keys(link), id, status, simulation?.output ?? null, simulation?.checkpoint ?? null],
        );
        return result.rows[0]?.status === status;
      });
    },

    async cancel(link, id) {
      if (!UUID.test(id)) return false;
      return withGrant(link, false, async (db) => {
        const result = await db.write(
          TABLE,
          `
          UPDATE social_telegram_orders o SET status = 'cancelled' FROM social_telegram_links l
          WHERE ${owned} AND o.id = $6 AND o.status IN ('open','reviewed')`,
          [...keys(link), id],
        );
        return result.rowCount === 1;
      });
    },

    // Use the exact same immutable signing snapshot at both authorization
    // gates. Only the stored digest and status change before dispatch.
    async canSubmit(link, order, digest) {
      if (!signing(order) || (digest !== undefined && !DIGEST.test(digest))) return false;
      const expected = digest === undefined ? order : { ...order, status: "submitted", digest };
      const result = await autocommitRead(
        pool,
        "social",
        `
        SELECT 1 FROM social_telegram_orders o, social_telegram_links l
        WHERE ${authorized} AND o.mode='live' AND ${ORDER} = $7::jsonb`,
        [...keys(link), order.id, expected],
      );
      return result.rowCount === 1;
    },

    async persist(link, order, digest) {
      if (!signing(order) || !DIGEST.test(digest)) return false;
      try {
        return await withGrant(link, false, async (db) => {
          const result = await db.write(
            TABLE,
            `
            UPDATE social_telegram_orders o SET status = 'submitted', digest = $8 FROM social_telegram_links l
            WHERE ${authorized} AND o.mode='live' AND o.status='signing' AND ${ORDER} = $7::jsonb`,
            [...keys(link), order.id, order, digest],
          );
          return result.rowCount === 1;
        });
      } catch (error) {
        if (
          error instanceof DatabaseError &&
          error.constraint === "social_telegram_orders_digest_key" &&
          error.code === "23505"
        )
          return false;
        throw error;
      }
    },

    async failSigning(id) {
      if (!UUID.test(id)) return false;
      const result = await autocommitWrite(
        pool,
        "social",
        TABLE,
        `UPDATE social_telegram_orders SET status='failed'
         WHERE bot_id=$1 AND id=$2 AND mode='live' AND status='signing' AND digest IS NULL`,
        [botId, id],
      );
      return result.rowCount === 1;
    },

    // Reconcile exactly the saved snapshot even after unlink. A timeout,
    // stale copy or competing worker cannot release a submitted wallet.
    async settle(order, proof, notify = false) {
      if (
        order.mode !== "live" ||
        order.status !== "submitted" ||
        !UUID.test(order.id) ||
        !order.digest ||
        !DIGEST.test(order.digest) ||
        proof.digest !== order.digest ||
        (proof.status !== "confirmed" && proof.status !== "failed")
      )
        return false;
      const receipt = proof.status === "confirmed" ? proof.receipt : null;
      const checkpoint =
        proof.status === "confirmed" ? proof.receipt?.checkpoint : proof.checkpoint;
      if (!validCheckpoint(checkpoint) || (receipt && !matches(order, receipt))) return false;
      const result = await autocommitWrite(
        pool,
        "social",
        TABLE,
        `UPDATE social_telegram_orders o SET status=$4,
           settled_output=$5, settled_checkpoint=$6, settled_event_index=$7
           ${notify ? ", receipt_pending_since=clock_timestamp()" : ""}
         WHERE o.bot_id=$1 AND o.id=$2 AND o.mode='live'
           AND o.status='submitted' AND ${ORDER}=$3::jsonb`,
        [
          botId,
          order.id,
          order,
          proof.status,
          receipt?.output ?? null,
          checkpoint,
          receipt?.eventIndex ?? null,
        ],
      );
      return result.rowCount === 1;
    },

    async pending(afterId, limit = 100) {
      if (afterId !== undefined && !UUID.test(afterId)) return [];
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) return [];
      const result = await autocommitRead<Row>(
        pool,
        "social",
        `
        SELECT ${ORDER} AS receipt FROM social_telegram_orders o
        WHERE o.bot_id = $1 AND o.status='submitted' AND ($2::uuid IS NULL OR o.id > $2)
        ORDER BY o.id LIMIT $3`,
        [botId, afterId ?? null, limit],
      );
      return result.rows.map((row) => row.receipt);
    },

    async recent(link) {
      const result = await autocommitRead<Row>(
        pool,
        "social",
        `
        SELECT ${ORDER} AS receipt FROM social_telegram_orders o, social_telegram_links l
        WHERE ${owned} ORDER BY o.created_at DESC, o.id DESC LIMIT 5`,
        keys(link),
      );
      return result.rows.map((row) => row.receipt);
    },
  };
}
