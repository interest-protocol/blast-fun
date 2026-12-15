import type { Pool } from "pg";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { autocommitRead, autocommitWrite } from "@blast/core/modules/database/transaction.ts";

import type { BotReply } from "../bot.ts";
import type { TelegramLink } from "../store.ts";
import { id as telegramId } from "../bot-wire.ts";
import { telegramWalletMemberSql } from "../membership.ts";

type RecordRow = {
  sender: string;
  side: "buy" | "sell";
  symbol: string;
  amount: string;
  minimum: string;
  wallet: string;
  digest: string;
  checkpoint: string;
} & (
  | { status: "confirmed"; output: string; event: number }
  | { status: "failed"; output: null; event: null }
);

// Read through the exact original activation. Reconnecting the same Telegram
// ID, Blast account or wallet must never inherit an earlier grant's receipts.
const visible = `
  SELECT l.telegram_id AS sender, o.side, o.status, o.symbol, o.amount, o.minimum,
    o.wallet_address AS wallet, o.digest, o.settled_checkpoint AS checkpoint,
    o.settled_output AS output, o.settled_event_index AS event
  FROM social_telegram_orders o
  JOIN social_telegram_links l USING (bot_id, account_id, grant_id, telegram_id)
  JOIN social_telegram_wallets w ON w.bot_id=o.bot_id AND w.account_id=o.account_id
    AND w.grant_id=o.grant_id AND w.wallet_id=o.wallet_id AND w.address=o.wallet_address
    AND w.activation_id=o.activation_id
  WHERE o.bot_id=$1 AND o.mode='live' AND o.digest IS NOT NULL
    AND o.status IN ('confirmed','failed') AND o.settled_checkpoint IS NOT NULL
    AND ${telegramWalletMemberSql("l.account_id", "l.address")}`;

function render(row: RecordRow) {
  const buy = row.side === "buy";
  const input = row.amount + " " + (buy ? "SUI" : row.symbol);
  const unit = buy ? row.symbol : "SUI";
  const title = "Blast · " + (buy ? "Buy" : "Sell");
  const trade =
    row.status === "confirmed"
      ? [
          title + " confirmed",
          input + " → " + row.output + " " + unit,
          "Reviewed minimum " + row.minimum + " " + unit,
          "Checkpoint " + row.checkpoint + " · Event " + row.event,
        ]
      : [
          title + " failed on Sui",
          "Requested " + input + " for " + unit,
          "No fill. Network fees may apply.",
          "Checkpoint " + row.checkpoint,
        ];
  return [
    ...trade,
    "Wallet " + row.wallet.slice(0, 8) + "…" + row.wallet.slice(-6),
    "https://suiscan.xyz/mainnet/tx/" + row.digest,
  ].join("\n");
}

type Send = (sender: string, text: string) => Promise<void>;

export function createReceipts(pool: Pool, botId: string, send: Send) {
  async function history(link: TelegramLink): Promise<BotReply> {
    const result = await autocommitRead<RecordRow>(
      pool,
      "social",
      visible +
        `
      AND l.account_id=$2 AND l.telegram_id=$3 AND l.grant_id=$4 AND l.address=$5
      ORDER BY o.created_at DESC, o.id DESC LIMIT 5`,
      [botId, link.accountId, link.telegramId, link.grantId, link.address],
    );
    return {
      text:
        result.rows.map(render).join("\n\n") ||
        "No verified trades for your connected wallets yet.",
    };
  }

  async function deliver(id: string, queuedAt: number, signal: AbortSignal) {
    // Use a new snapshot after the claim commits. No user-supplied recipient
    // and no cached membership, wallet, model context or trial authorization.
    const {
      rows: [row],
    } = await autocommitRead<RecordRow>(pool, "social", visible + " AND o.id=$2", [botId, id]);
    const age = Date.now() - queuedAt;
    if (
      !row ||
      !Number.isSafeInteger(age) ||
      age < 0 ||
      age > 300_000 ||
      signal.aborted ||
      !telegramId.safeParse(Number(row.sender)).success ||
      String(Number(row.sender)) !== row.sender
    )
      return "skipped";
    try {
      await send(row.sender, render(row) + "\n/receipts · Recent trades");
      return "accepted";
    } catch {
      return "unknown";
    }
  }

  async function drain(limit: number, signal: AbortSignal) {
    if (signal.aborted) return;
    if (!Number.isInteger(limit) || limit < 1 || limit > 8)
      throw new RangeError("Invalid receipt batch");
    // Consume before network I/O. Ambiguous send outcomes are never retried.
    // The verified trade remains available through /receipts even after a crash.
    const { rows } = await autocommitWrite<"social", { id: string; queuedAt: number }>(
      pool,
      "social",
      "social_telegram_orders",
      `
      UPDATE social_telegram_orders o SET receipt_pending_since=NULL
      FROM (
        SELECT id, receipt_pending_since FROM social_telegram_orders
        WHERE bot_id=$1 AND receipt_pending_since IS NOT NULL
        ORDER BY receipt_pending_since, id LIMIT $2 FOR UPDATE SKIP LOCKED
      ) q WHERE o.id=q.id AND o.bot_id=$1 AND o.receipt_pending_since=q.receipt_pending_since
      RETURNING o.id, floor(extract(epoch FROM q.receipt_pending_since) * 1000)::float8 AS "queuedAt"`,
      [botId, limit],
    );
    if (!rows.length) return;
    const outcomes = await Promise.allSettled(
      rows.map(async ({ id, queuedAt }) =>
        !signal.aborted ? deliver(id, queuedAt, signal) : ("skipped" as const),
      ),
    );
    const counts = { accepted: 0, skipped: 0, unknown: 0, errors: 0 };
    for (const result of outcomes) {
      if (result.status === "rejected") counts.errors++;
      else counts[result.value]++;
    }
    observeMetric("telegram.trade.receipts", counts);
  }

  return { history, drain };
}
