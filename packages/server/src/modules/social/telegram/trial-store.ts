import { usage as receiptSchema, type Usage, type Model } from "./agent-model.ts";
import type { Pool } from "pg";

import {
  autocommitRead,
  type ModuleTransaction,
  withTransaction,
} from "@blast/core/modules/database/transaction.ts";
import { telegramWalletMemberSql } from "./membership.ts";
import type { TelegramLink } from "./store.ts";

export type { Model } from "./agent-model.ts";
export type Reservation = Readonly<{ id: string; model: Model }>;
export type DeliveryAccess = "ready" | "held" | "denied";

export type Access = Readonly<{
  plan: "invite" | "eligible" | "trial" | "budget" | "expired" | "paid";
  untilMs: number | null;
  remaining: number;
  model?: Model;
  heldUsd?: number;
}>;

export interface TrialStore {
  status(link: TelegramLink): Promise<Access>;
  activate(link: TelegramLink): Promise<Access>;
  choose(link: TelegramLink, model: Model): Promise<Access>;
  reserve(link: TelegramLink): Promise<Reservation | null>;
  settle(id: string, usage: Usage): Promise<void>;
  release(id: string): Promise<void>;
  canUse(link: TelegramLink): Promise<boolean>;
  deliveryAccess(link: TelegramLink): Promise<DeliveryAccess>;
}

const DENIED: Access = { plan: "expired", untilMs: null, remaining: 0 };
const CURRENT = `l.bot_id = $1 AND l.account_id = $2 AND l.telegram_id = $3
  AND l.grant_id = $4 AND l.address = $5 AND ${telegramWalletMemberSql("l.account_id", "l.address")}`;
const LOCK =
  "pg_advisory_xact_lock(hashtextextended('social_telegram_ai:' || account_id::text, 0))";
const TRIAL_END = "a.created_at + interval '72 hours'";
const TRIAL_LIMIT = 100_000;
const FRIEND_BUDGET_USD = 10;
const STANDARD_FUNDING_FACTOR = 1.055;
// The 4,096-token hold includes up to 512 output tokens at $0.50/M.
// Reserve above that bound before dispatch, including on ambiguous timeouts.
const TRIAL_HOLD_USD = 0.001;

export function trialInvites(raw?: string): ReadonlySet<string> {
  if (!raw?.trim()) return new Set();
  const ids = raw.split(",").map((value) => value.trim());
  if (ids.some((id) => !/^[1-9][0-9]{0,15}$/.test(id)))
    throw new Error("INVALID_TELEGRAM_TRIAL_IDS");
  return new Set(ids);
}

// Each reservation is either pending at its original hold or settled at
// actual OpenRouter usage. Keep trial tokens and prepaid USD independent,
// including when a late trial receipt arrives after the first top-up.
const METER = `
  SELECT l.account_id, l.bot_id, l.grant_id,
    CASE WHEN funds.gross IS NOT NULL THEN 'paid'
      WHEN NOT $6::boolean THEN 'invite'
      WHEN a.account_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM social_telegram_ai_access used WHERE used.trial_telegram_id = l.telegram_id
      ) THEN 'eligible'
      WHEN a.trial_telegram_id = l.telegram_id AND ${TRIAL_END} > statement_timestamp()
        THEN CASE WHEN (spent.trial_usd + ${TRIAL_HOLD_USD}) * ${STANDARD_FUNDING_FACTOR} <= ${FRIEND_BUDGET_USD}
          THEN 'trial' ELSE 'budget' END
      ELSE 'expired' END AS plan,
    CASE WHEN a.trial_telegram_id = l.telegram_id THEN ${TRIAL_END} END AS trial_end,
    coalesce(a.paid_model, 'haiku') AS paid_model,
    greatest(0, ${TRIAL_LIMIT} - spent.tokens) AS tokens,
    greatest(0, funds.gross - spent.cost - funds.buffer) AS available,
    ${TRIAL_LIMIT} - spent.settled_tokens >= 4096 AND
      (spent.settled_trial_usd + ${TRIAL_HOLD_USD}) * ${STANDARD_FUNDING_FACTOR} <= ${FRIEND_BUDGET_USD}
      AS trial_if_released,
    funds.gross - spent.settled_cost - funds.buffer >= 0.001 AS paid_if_released,
    greatest(0, least(funds.buffer, funds.gross - spent.cost)) AS held
  FROM social_telegram_links l
  LEFT JOIN social_telegram_ai_access a ON a.account_id = l.account_id
  CROSS JOIN LATERAL (
    SELECT sum(c.amount_usd) AS gross,
      coalesce(sum(c.amount_usd * c.buffer_bps * 0.0001) FILTER (WHERE released.payment_id IS NULL), 0) AS buffer
    FROM social_telegram_ai_credits c
    LEFT JOIN social_telegram_ai_releases released USING (payment_id)
    WHERE c.account_id = l.account_id
  ) funds
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(coalesce(u.tokens, r.held_tokens)) FILTER (WHERE r.plan = 'trial'), 0) AS tokens,
      coalesce(sum(u.tokens) FILTER (WHERE r.plan = 'trial'), 0) AS settled_tokens,
      coalesce(sum(u.cost_usd) FILTER (WHERE r.plan = 'trial'), 0) AS settled_trial_usd,
      coalesce(sum(u.cost_usd) FILTER (WHERE r.plan = 'paid'), 0) AS settled_cost,
      coalesce(sum(coalesce(u.cost_usd, ${TRIAL_HOLD_USD})) FILTER (WHERE r.plan = 'trial'), 0) AS trial_usd,
      coalesce(sum(coalesce(u.cost_usd, r.held_usd)) FILTER (WHERE r.plan = 'paid'), 0) AS cost
    FROM social_telegram_ai_reservations r
    LEFT JOIN social_telegram_ai_usage u ON u.reservation_id = r.id
    WHERE r.account_id = l.account_id
  ) spent
  WHERE ${CURRENT}`;

// Keep affordability in exact PostgreSQL numeric. Convert to JS numbers
// only for the public display contract.
const AFFORDABLE = "(plan = 'trial' AND tokens >= 4096) OR (plan = 'paid' AND available >= 0.001)";
const STATUS = `
  SELECT plan, floor(extract(epoch FROM trial_end) * 1000)::float8 AS "untilMs",
    tokens::float8 AS tokens, available::float8 AS available, held::float8 AS held,
    paid_model AS model, (${AFFORDABLE}) AS affordable,
    CASE WHEN plan IN ('trial','budget') THEN trial_if_released
         WHEN plan = 'paid' THEN paid_if_released ELSE false END AS recoverable
  FROM (${METER}) meter`;

type Meter = {
  plan: Access["plan"];
  untilMs: number | null;
  tokens: number;
  available: number;
  held: number;
  model: Model;
  affordable: boolean;
  recoverable: boolean;
};

function access(row?: Meter): Access {
  if (!row) return DENIED;
  const { plan, untilMs } = row;
  if (plan === "paid")
    return { plan, untilMs: null, model: row.model, remaining: row.available, heldUsd: row.held };
  if (plan === "trial") return { plan, untilMs, model: "haiku", remaining: row.tokens };
  return { plan, untilMs, remaining: 0 };
}

export function createTrialStore(pool: Pool, botId: string, invited = trialInvites()): TrialStore {
  const keys = (link: TelegramLink) => [
    botId,
    link.accountId,
    link.telegramId,
    link.grantId,
    link.address,
  ];
  const meterKeys = (link: TelegramLink) => [...keys(link), invited.has(link.telegramId)];
  const meter = async (link: TelegramLink) =>
    (await autocommitRead<Meter>(pool, "social", STATUS, meterKeys(link))).rows[0];

  // Lock the link against unlink and serialize each account across bots,
  // grants and concurrent settlements. Re-read the meter after the wait.
  function locked<T>(
    link: TelegramLink,
    denied: T,
    run: (db: ModuleTransaction<"social">) => Promise<T>,
  ) {
    return withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const live = await db.read(
        `SELECT ${LOCK} FROM social_telegram_links l WHERE ${CURRENT} FOR SHARE OF l`,
        keys(link),
      );
      return live.rowCount ? run(db) : denied;
    });
  }

  async function record(id: string, usage: Usage | null) {
    const values = usage === null ? [id, null, 0, 0] : [id, usage.id, usage.tokens, usage.cost];
    await withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const found = await db.read(
        `
        SELECT ${LOCK} FROM social_telegram_ai_reservations WHERE id = $1 AND bot_id = $2`,
        [id, botId],
      );
      if (!found.rowCount) throw new Error("Unknown AI reservation");
      const receipt = await db.write(
        "social_telegram_ai_usage",
        `
        INSERT INTO social_telegram_ai_usage (reservation_id, generation_id, tokens, cost_usd)
        VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        values,
      );
      if (receipt.rowCount) return;
      const replay = await db.read(
        `
        SELECT 1 FROM social_telegram_ai_usage
        WHERE reservation_id = $1 AND generation_id IS NOT DISTINCT FROM $2 AND tokens = $3 AND cost_usd = $4`,
        values,
      );
      if (!replay.rowCount) throw new Error("Conflicting AI receipt");
    });
  }

  return {
    async status(link) {
      return access(await meter(link));
    },

    async canUse(link) {
      return (await meter(link))?.affordable === true;
    },

    // Unsettled reservations can temporarily consume the last available
    // request. Only defer if releasing them could actually restore access.
    async deliveryAccess(link) {
      const state = await meter(link);
      if (state?.affordable) return "ready";
      return state?.recoverable ? "held" : "denied";
    },

    async activate(link) {
      if (!invited.has(link.telegramId)) return access(await meter(link));
      return locked(link, DENIED, async (db) => {
        await db.write(
          "social_telegram_ai_access",
          `
          INSERT INTO social_telegram_ai_access (account_id, trial_telegram_id)
          SELECT l.account_id, l.telegram_id FROM social_telegram_links l WHERE ${CURRENT}
            AND NOT EXISTS (SELECT 1 FROM social_telegram_ai_credits c WHERE c.account_id = l.account_id)
          ON CONFLICT DO NOTHING`,
          keys(link),
        );
        return access((await db.read<Meter>(STATUS, meterKeys(link))).rows[0]);
      });
    },

    async choose(link, model) {
      if (model !== "haiku" && model !== "deepseek") return DENIED;
      return locked(link, DENIED, async (db) => {
        await db.write(
          "social_telegram_ai_access",
          `
          INSERT INTO social_telegram_ai_access (account_id, paid_model)
          SELECT l.account_id, $6 FROM social_telegram_links l WHERE ${CURRENT}
            AND EXISTS (SELECT 1 FROM social_telegram_ai_credits c WHERE c.account_id = l.account_id)
          ON CONFLICT (account_id) DO UPDATE SET paid_model = excluded.paid_model`,
          [...keys(link), model],
        );
        return access((await db.read<Meter>(STATUS, meterKeys(link))).rows[0]);
      });
    },

    async reserve(link) {
      return locked(link, null, async (db) => {
        const result = await db.write<Reservation>(
          "social_telegram_ai_reservations",
          `
          INSERT INTO social_telegram_ai_reservations (account_id, bot_id, grant_id, plan, model)
          SELECT account_id, bot_id, grant_id, plan, CASE WHEN plan = 'paid' THEN paid_model ELSE 'haiku' END
          FROM (${METER}) meter WHERE ${AFFORDABLE}
          RETURNING id, model`,
          meterKeys(link),
        );
        return result.rows[0] ?? null;
      });
    },

    // A provider can report a billable generation after logout or expiry.
    // Unknown outcomes keep the hold. A conflicting receipt cannot replace
    // a prior bill or settle a second reservation.
    async settle(id, usage) {
      if (!receiptSchema.safeParse(usage).success) throw new Error("Invalid AI usage");
      await record(id, usage);
    },

    // Caller has proof no billing occurred. A missing provider response
    // alone is insufficient. No synthetic generation ID is ever created.
    async release(id) {
      await record(id, null);
    },
  };
}
