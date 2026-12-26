import type { Pool } from "pg";

import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";
import {
  autocommitRead,
  autocommitWrite,
  type ModuleTransaction,
  withTransaction,
} from "@blast/core/modules/database/transaction.ts";
import { telegramWalletMemberSql } from "../membership.ts";
import type { TelegramLink } from "../store.ts";
import type { Coin, Routine, RoutineInput, RoutineStore } from "./types.ts";

const WATCH_LIMIT = 20;
const ACTIVE_LIMIT = 10;
const DRAFT_LIMIT = 5;
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MEMBER = telegramWalletMemberSql("l.account_id", "l.address");
const CURRENT = `l.bot_id = $1 AND l.account_id = $2 AND l.telegram_id = $3
  AND l.grant_id = $4 AND l.address = $5 AND ${MEMBER}`;

// A draft shows its first tick if approved now. Approval fixes the actual time.
const FIRST_TICK = "statement_timestamp() + make_interval(mins => coalesce(r.interval_minutes, 0))";
const ROUTINE = `r.id, r.launch_id AS "launchId", r.symbol, r.kind, r.amount, r.interval_minutes AS "intervalMinutes",
  r.direction, r.price, floor(extract(epoch FROM coalesce(r.next_at, ${FIRST_TICK})) * 1000)::float8 AS "nextAtMs"`;

function routine(row: Routine): Routine {
  const { id, launchId, symbol, nextAtMs, kind } = row;
  return kind === "dca"
    ? {
        id,
        launchId,
        symbol,
        nextAtMs,
        kind,
        amount: row.amount,
        intervalMinutes: row.intervalMinutes,
      }
    : { id, launchId, symbol, nextAtMs, kind, direction: row.direction, price: row.price };
}

function validCoin(coin: Coin) {
  return (
    /^0x[0-9a-f]{64}$/.test(coin.launchId) && /^[_A-Za-z][_A-Za-z0-9]{0,127}$/.test(coin.symbol)
  );
}

function validInput(input: RoutineInput) {
  if (!validCoin(input)) return false;
  if (input.kind === "price") {
    return (
      (input.direction === "above" || input.direction === "below") &&
      /^[0-9]{1,20}([.][0-9]{1,30})?$/.test(input.price) &&
      !!exactDecimal(input.price)?.n
    );
  }
  if (
    input.kind !== "dca" ||
    !Number.isInteger(input.intervalMinutes) ||
    input.intervalMinutes < 5 ||
    input.intervalMinutes > 43_200 ||
    input.amount.length > 21
  )
    return false;
  const amount = exactDecimal(input.amount);
  return !!amount?.n && amount.scale <= 9 && unitsAt(amount, 9, "floor") <= 0xffff_ffff_ffff_ffffn;
}

export function createRoutineStore(pool: Pool, botId: string): RoutineStore {
  const keys = (link: TelegramLink) => [
    botId,
    link.accountId,
    link.telegramId,
    link.grantId,
    link.address,
  ];

  // Serialize cap checks and approvals with disconnect and other writes on
  // this grant. A second statement sees any changes committed while waiting.
  function locked<T>(
    link: TelegramLink,
    denied: T,
    run: (db: ModuleTransaction<"social">) => Promise<T>,
  ) {
    return withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const granted = await db.read(
        `SELECT 1 FROM social_telegram_links l WHERE ${CURRENT} FOR UPDATE OF l`,
        keys(link),
      );
      return granted.rowCount ? run(db) : denied;
    });
  }

  return {
    async watch(link, coin) {
      if (!validCoin(coin)) return false;
      return locked(link, false, async (db) => {
        const watches = await db.read<{ launch_id: string }>(
          "SELECT launch_id FROM social_telegram_watchlist WHERE grant_id = $1",
          [link.grantId],
        );
        if (watches.rows.some((row) => row.launch_id === coin.launchId)) return true;
        if (watches.rows.length >= WATCH_LIMIT) return false;
        await db.write(
          "social_telegram_watchlist",
          `
          INSERT INTO social_telegram_watchlist (grant_id, launch_id, symbol) VALUES ($1, $2, $3)`,
          [link.grantId, coin.launchId, coin.symbol],
        );
        return true;
      });
    },

    async unwatch(link, launchId) {
      const result = await autocommitWrite(
        pool,
        "social",
        "social_telegram_watchlist",
        `
        DELETE FROM social_telegram_watchlist w USING social_telegram_links l
        WHERE w.grant_id = l.grant_id AND ${CURRENT} AND w.launch_id = $6`,
        [...keys(link), launchId],
      );
      return result.rowCount === 1;
    },

    async watchlist(link) {
      const result = await autocommitRead<Coin>(
        pool,
        "social",
        `
        SELECT w.launch_id AS "launchId", w.symbol
        FROM social_telegram_watchlist w JOIN social_telegram_links l USING (grant_id)
        WHERE ${CURRENT} ORDER BY w.created_at DESC, w.launch_id LIMIT ${WATCH_LIMIT}`,
        keys(link),
      );
      return result.rows;
    },

    async draft(link, input) {
      if (!validInput(input)) return null;
      return locked(link, null, async (db) => {
        await db.write(
          "social_telegram_routines",
          `
          DELETE FROM social_telegram_routines WHERE grant_id = $1 AND draft_expires_at <= statement_timestamp()`,
          [link.grantId],
        );
        const fields =
          input.kind === "dca"
            ? [input.amount, input.intervalMinutes, null, null]
            : [null, null, input.direction, input.price];
        const result = await db.write<Routine>(
          "social_telegram_routines",
          `
          INSERT INTO social_telegram_routines AS r (grant_id, launch_id, symbol, kind, amount, interval_minutes, direction, price)
          SELECT $1::uuid, $2, $3, $4, $5, $6, $7, $8
          WHERE (SELECT count(*) FROM social_telegram_routines WHERE grant_id = $1 AND draft_expires_at IS NOT NULL) < ${DRAFT_LIMIT}
          RETURNING ${ROUTINE}`,
          [link.grantId, input.launchId, input.symbol, input.kind, ...fields],
        );
        return result.rows[0] ? routine(result.rows[0]) : null;
      });
    },

    async approve(link, id) {
      if (!ID.test(id)) return null;
      return locked(link, null, async (db) => {
        const result = await db.write<Routine>(
          "social_telegram_routines",
          `
          UPDATE social_telegram_routines AS r SET draft_expires_at = NULL, next_at = ${FIRST_TICK}
          WHERE r.grant_id = $1 AND r.id = $2 AND r.draft_expires_at > clock_timestamp()
            AND (SELECT count(*) FROM social_telegram_routines WHERE grant_id = $1 AND next_at IS NOT NULL) < ${ACTIVE_LIMIT}
            AND NOT EXISTS (
              SELECT 1 FROM social_telegram_routines a
              WHERE a.grant_id = r.grant_id AND a.launch_id = r.launch_id AND a.kind = r.kind AND a.next_at IS NOT NULL
                AND ((a.direction = r.direction AND a.price::numeric = r.price::numeric)
                  OR (a.interval_minutes = r.interval_minutes AND a.amount::numeric = r.amount::numeric))
            )
          RETURNING ${ROUTINE}`,
          [link.grantId, id],
        );
        return result.rows[0] ? routine(result.rows[0]) : null;
      });
    },

    async list(link) {
      const result = await autocommitRead<Routine>(
        pool,
        "social",
        `
        SELECT ${ROUTINE} FROM social_telegram_routines r JOIN social_telegram_links l USING (grant_id)
        WHERE ${CURRENT} AND r.next_at IS NOT NULL ORDER BY r.next_at, r.id LIMIT ${ACTIVE_LIMIT}`,
        keys(link),
      );
      return result.rows.map(routine);
    },

    async current(link, id) {
      if (!ID.test(id)) return false;
      const result = await autocommitRead(
        pool,
        "social",
        `
        SELECT 1 FROM social_telegram_routines r JOIN social_telegram_links l USING (grant_id)
        WHERE ${CURRENT} AND r.id = $6 AND r.next_at IS NOT NULL`,
        [...keys(link), id],
      );
      return result.rowCount === 1;
    },

    async cancel(link, id) {
      if (!ID.test(id)) return false;
      const result = await autocommitWrite(
        pool,
        "social",
        "social_telegram_routines",
        `
        DELETE FROM social_telegram_routines r USING social_telegram_links l
        WHERE r.grant_id = l.grant_id AND ${CURRENT} AND r.id = $6`,
        [...keys(link), id],
      );
      return result.rowCount === 1;
    },

    // Advance from now before returning a tick. A slow or crashed poller
    // skips a reminder instead of queuing catch-up messages after downtime.
    async claim(limit = 20) {
      if (!Number.isSafeInteger(limit) || limit < 1) return [];
      const result = await autocommitWrite<"social", Routine & TelegramLink>(
        pool,
        "social",
        "social_telegram_routines",
        `
        UPDATE social_telegram_routines AS r
        SET next_at = clock_timestamp() + make_interval(mins => coalesce(r.interval_minutes, 1))
        FROM (
          SELECT q.id, l.account_id, l.address, l.telegram_id, l.grant_id, l.linked_at
          FROM social_telegram_routines q JOIN social_telegram_links l USING (grant_id)
          WHERE l.bot_id = $1 AND q.next_at <= statement_timestamp() AND ${MEMBER}
          ORDER BY q.next_at, q.id LIMIT $2
          FOR UPDATE OF q SKIP LOCKED FOR SHARE OF l SKIP LOCKED
        ) due WHERE r.id = due.id
        RETURNING ${ROUTINE}, due.account_id AS "accountId", due.address, due.telegram_id AS "telegramId",
          due.grant_id AS "grantId", floor(extract(epoch FROM due.linked_at) * 1000)::float8 AS "linkedAtMs"`,
        [botId, Math.min(100, limit)],
      );
      return result.rows.map((row) => {
        const { accountId, address, telegramId, grantId, linkedAtMs } = row;
        return {
          link: { accountId, address, telegramId, grantId, linkedAtMs },
          routine: routine(row),
        };
      });
    },
  };
}
