import type { Pool } from "pg";

import { createOrderStore, type OrderStore } from "./trades/storage.ts";
import {
  autocommitRead,
  type ModuleTransaction,
  withTransaction,
} from "@blast/core/modules/database/transaction.ts";
import { telegramWalletMemberSql } from "./membership.ts";
import type { TelegramLink } from "./store.ts";

export type BotWallet = Readonly<{ walletId: string; address: string }>;

export type OrderInput = Readonly<{
  mode: "paper" | "live";
  walletAddress: string;
  coinType: string;
  slippageBps: number;
  limitPrice?: string;
  walletId: string;
  side: "buy" | "sell";
  launchId: string;
  symbol: string;
  amount: string;
  minimum: string;
  output: string;
}>;

export type Order = OrderInput &
  Readonly<{
    id: string;
    status:
      | "open"
      | "reviewed"
      | "cancelled"
      | "simulating"
      | "simulated"
      | "signing"
      | "submitted"
      | "confirmed"
      | "failed";
    expiresAtMs: number;
    digest: string | null;
    simulation?: Readonly<{ output: string; checkpoint: string }>;
    settlement?: Readonly<{ output: string; checkpoint: string; eventIndex: number }>;
  }>;

export interface ManualStore extends OrderStore {
  ownerDid(link: TelegramLink): Promise<string | null>;
  wallets(link: TelegramLink): Promise<BotWallet[]>;
  wallet(link: TelegramLink, walletId: string): Promise<BotWallet | null>;
  enable(link: TelegramLink, wallet: BotWallet): Promise<boolean>;
  disable(link: TelegramLink, walletId: string): Promise<boolean>;
  alerts(link: TelegramLink, enabled?: boolean): Promise<boolean>;
  subscribers(afterGrantId?: string): Promise<TelegramLink[]>;
}

const MEMBER = telegramWalletMemberSql("l.account_id", "l.address");
const CURRENT = `l.bot_id = $1 AND l.account_id = $2 AND l.telegram_id = $3
  AND l.grant_id = $4 AND l.address = $5 AND ${MEMBER}`;
const ADDRESS = /^0x[0-9a-f]{64}$/;

export function createManualStore(pool: Pool, botId: string): ManualStore {
  const keys = (link: TelegramLink) => [
    botId,
    link.accountId,
    link.telegramId,
    link.grantId,
    link.address,
  ];

  // Serialize opt-ins and button presses with each other and with revocation.
  // Read the latest activation *after* obtaining the lock. Never hold it for I/O
  // with Privy, Telegram or Sui.
  function withGrant<T>(
    link: TelegramLink,
    denied: T,
    run: (db: ModuleTransaction<"social">) => Promise<T>,
  ): Promise<T> {
    return withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const grant = await db.read(
        `SELECT 1 FROM social_telegram_links l WHERE ${CURRENT} FOR UPDATE OF l`,
        keys(link),
      );
      return grant.rowCount === 1 ? run(db) : denied;
    });
  }

  async function wallets(link: TelegramLink, walletId?: string) {
    const result = await autocommitRead<BotWallet>(
      pool,
      "social",
      `
      SELECT w.wallet_id AS "walletId", w.address FROM social_telegram_wallets w
      JOIN social_telegram_links l USING (bot_id, account_id, grant_id)
      WHERE ${CURRENT} AND ($6::text IS NULL OR w.wallet_id = $6)
      ORDER BY w.address <> l.address, w.wallet_id`,
      [...keys(link), walletId ?? null],
    );
    return result.rows;
  }

  return {
    ...createOrderStore(pool, { botId, keys, withGrant, current: CURRENT }),

    async ownerDid(link) {
      const result = await autocommitRead<{ privy_did: string }>(
        pool,
        "social",
        `
        SELECT e.privy_did FROM social_telegram_links l
        JOIN presale_embedded_wallets e ON e.address = l.address
        WHERE ${CURRENT} LIMIT 2`,
        keys(link),
      );
      return result.rows.length === 1 ? result.rows[0].privy_did : null;
    },

    wallets,

    async wallet(link, walletId) {
      if (!walletId) return null;
      return (await wallets(link, walletId))[0] ?? null;
    },

    // The authenticated web route supplies a wallet verified against Privy.
    // The primary address is the only one cached by presale_embedded_wallets.
    async enable(link, wallet) {
      if (
        wallet.walletId.startsWith("ai-") ||
        !ADDRESS.test(wallet.address) ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(wallet.walletId)
      )
        return false;
      return withGrant(link, false, async (db) => {
        const values = [botId, link.accountId, link.grantId, wallet.walletId, wallet.address];
        const inserted = await db.write(
          "social_telegram_wallets",
          `
          INSERT INTO social_telegram_wallets (bot_id, account_id, grant_id, wallet_id, address)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          values,
        );
        if (inserted.rowCount) return true;
        const existing = await db.read(
          `
          SELECT 1 FROM social_telegram_wallets WHERE bot_id = $1 AND account_id = $2
            AND grant_id = $3 AND wallet_id = $4 AND address = $5`,
          values,
        );
        return existing.rowCount === 1;
      });
    },

    async disable(link, walletId) {
      return withGrant(link, false, async (db) => {
        const result = await db.write(
          "social_telegram_wallets",
          `
          DELETE FROM social_telegram_wallets
          WHERE bot_id = $1 AND account_id = $2 AND grant_id = $3 AND wallet_id = $4`,
          [botId, link.accountId, link.grantId, walletId],
        );
        return result.rowCount === 1;
      });
    },

    async alerts(link, enabled) {
      if (enabled === undefined) {
        const result = await autocommitRead(
          pool,
          "social",
          `
          SELECT 1 FROM social_telegram_alerts JOIN social_telegram_links l USING (grant_id)
          WHERE ${CURRENT}`,
          keys(link),
        );
        return result.rowCount === 1;
      }
      return withGrant(link, false, async (db) => {
        await db.write(
          "social_telegram_alerts",
          enabled
            ? "INSERT INTO social_telegram_alerts (grant_id) VALUES ($1) ON CONFLICT DO NOTHING"
            : "DELETE FROM social_telegram_alerts WHERE grant_id = $1",
          [link.grantId],
        );
        return enabled;
      });
    },

    async subscribers(afterGrantId) {
      const result = await autocommitRead<TelegramLink>(
        pool,
        "social",
        `
        SELECT l.account_id AS "accountId", l.address, l.telegram_id AS "telegramId",
          l.grant_id AS "grantId", floor(extract(epoch FROM l.linked_at) * 1000)::float8 AS "linkedAtMs"
        FROM social_telegram_alerts JOIN social_telegram_links l USING (grant_id)
        WHERE l.bot_id = $1 AND ($2::uuid IS NULL OR l.grant_id > $2) AND ${MEMBER}
        ORDER BY l.grant_id LIMIT 100`,
        [botId, afterGrantId ?? null],
      );
      return result.rows;
    },
  };
}
