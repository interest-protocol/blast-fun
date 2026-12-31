import type { Pool } from "pg";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { isWholeSuiAddressInput, wholeSuiAddressProblem } from "@blast/core/lib/sui/ids.ts";
import { autocommitReader, withTransaction, type TransactionContext } from "@blast/core/modules/database/transaction.ts";
import { COIN_NAME_DEFAULT_DAYS, coinNameSchema } from "@blast/core/modules/social/contracts/coin-names.ts";
import { isCleanCoinName } from "@blast/core/modules/social/create/coin-text-policy.ts";
import { isReservedCoinName } from "@blast/core/modules/social/create/reserved-coins.ts";
import { ADMIN_CONSOLE_OPERATOR } from "@blast/server/modules/mission-control/operator/auth.ts";
import { claimRefund, oneRefundAtATime, recordRefundPayment, refundPayment } from "@blast/server/modules/social/promotions/refund-payment.ts";
import { appendSocialOperatorLog } from "@blast/server/modules/social/operator/framework.ts";
import { isValidTransactionDigest, normalizeSuiAddress } from "@mysten/sui/utils";

import { coinNameCoin } from "./coin.ts";
import {
  assignCoinName,
  banCoinName,
  closeCoinNameForRefund,
  noteCoinNameRefund,
  readBannedCoinNames,
  readCoinNameRefund,
  revokeCoinName,
  unbanCoinName,
  type CoinNameOrders,
} from "./orders.ts";

/**
 * The operator's view of coin names, and the remedies Jose kept for Blast
 * (2026-12-18): revoke any name at any time, for any reason or none, with no
 * refund (the reason is an internal note); grant a name without payment; ban a
 * name so nobody can have it (2026-12-22), together with revoking it or on its
 * own; and refund a paid order that lost its name: `refund` closes it, then the
 * operator sends the money, then `refund_sent` names the transaction, which has to
 * have paid the buyer on Sui. Until then the order stays on top of the list.
 * `refunded` closes one whose money was sent before. The price is `/api/admin/prices`. Stopping sales is configuration
 * (`BLAST_COIN_NAMES_PAUSED=1`). No route moves money out of the treasury.
 */
const HEADERS = { "Cache-Control": "no-store" };
const BANNED_LIMIT = 500;
const COIN_KEY = /^0x[0-9a-f]{64}$|^0x[0-9a-f]{1,64}::[A-Za-z0-9_]+::[A-Za-z0-9_]+$/;
const nameSchema = coinNameSchema.refine((name) => !name.startsWith("0x"));
const reasonSchema = z.string().trim().min(1).max(200).refine((value) => !/[\u0000-\u001f\u007f]/.test(value));
const digestSchema = z.string().refine(isValidTransactionDigest);
const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("revoke"),
    order_id: z.uuidv4(),
    reason: reasonSchema,
    /** Also bans the name, so nobody can buy it again. */
    ban: z.boolean().default(false),
  }),
  z.strictObject({ action: z.literal("ban"), name: nameSchema, reason: reasonSchema }),
  z.strictObject({ action: z.literal("unban"), name: nameSchema, reason: reasonSchema }),
  z.strictObject({
    action: z.literal("refund"),
    order_id: z.uuidv4(),
    /** Who sends the refund. */
    note: z.string().trim().min(1).max(200),
    /** A random id they choose and keep: only it records the money they send. */
    claim: z.uuidv4(),
    /** The record of a transaction that was another order's: the refund is opened again. */
    replaces: z.uuidv4().optional(),
  }),
  z.strictObject({ action: z.literal("refund_sent"), order_id: z.uuidv4(), digest: digestSchema, claim: z.uuidv4().optional(), replaces: z.uuidv4().optional() }),
  z.strictObject({
    action: z.literal("refunded"),
    order_id: z.uuidv4(),
    /** How it was refunded: "returned 50 SUI, tx 8vk…". A whole transaction id in it is checked on Sui. */
    note: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("assign"),
    name: nameSchema,
    /** The coin's coin type, or a presale's id; stored under the key its page reads. */
    coin_key: z.string().max(512).regex(COIN_KEY),
    /** The whole address: a short one would give the name to somebody else. */
    owner: z.string().trim().refine(isWholeSuiAddressInput, { error: ({ input }) => `Owner wallet: ${wholeSuiAddressProblem(String(input))}.` }),
    days: z.number().int().min(1).max(3660).default(COIN_NAME_DEFAULT_DAYS),
    /** Who granted it and why, kept on the row: "0xabc… · partner launch". */
    note: z.string().trim().min(1).max(200),
  }),
]);

function invalid(message: string) {
  return publicJson({ error: { code: "ADMIN_REQUEST_INVALID", message } }, { status: 400, headers: HEADERS });
}

function conflict(message: string) {
  return publicJson({ error: { code: "COIN_NAME_TAKEN", message } }, { status: 409, headers: HEADERS });
}

async function list(pool: Pool): Promise<Response> {
  const reader = autocommitReader(pool, "launchpad-coin-names", { label: "admin.coin_names" });
  // Recent orders with what the gas pool recorded for each payment. A payment
  // that succeeded on an order that is not a name is money we owe attention:
  // those come first, then refunds with no transaction yet, all of them and
  // whatever their age, and 200 others follow.
  // An order nobody paid is left out (Jose 2026-12-23), before the limit, so it
  // never pushes one with money off.
  // A payment that is out with no answer yet may have landed, so it stays.
  const orders = reader.read<{
    id: string; name: string; coin_key: string; buyer_address: string; amount_units: string; currency: string;
    state: string; digest: string | null; started_at: Date | null; ends_at: Date | null; revoked_reason: string | null;
    assigned_by: string | null; payment_status: string | null; owed: boolean; untold: boolean;
    refunded_at: Date | null; refund_note: string | null; refund_announced: boolean; refund_digest: string | null; refund_record: string | null;
  }>(
    `SELECT * FROM (
       SELECT owing.*, row_number() OVER (PARTITION BY owed OR untold ORDER BY (state = 'paid') DESC, created_at DESC) AS place
         FROM (
           SELECT o.id, o.name, o.coin_key, o.buyer_address, o.amount_units, o.currency, o.state, o.digest,
                  o.started_at, o.ends_at, o.revoked_reason, o.assigned_by, r.effects_status AS payment_status,
                  o.refunded_at, o.refund_note, o.refund_announced, f.digest AS refund_digest, f.record_id AS refund_record, o.created_at,
                  ((r.effects_status = 'success' AND o.state NOT IN ('paid', 'ended', 'revoked') AND o.refunded_at IS NULL) IS TRUE) AS owed,
                  (o.refunded_at IS NOT NULL AND f.digest IS NULL) AS untold
             FROM mission_control_coin_name o
             LEFT JOIN presale_sponsor_reservations r ON r.id = o.id AND r.intent = 'coin_name'
             LEFT JOIN mission_control_order_refund f ON f.order_id = o.id
            WHERE o.state NOT IN ('held', 'expired') OR o.refunded_at IS NOT NULL
               OR r.effects_status = 'success' OR r.state IN ('submitted', 'unconfirmed')
         ) owing
     ) placed
      WHERE owed OR untold OR place <= 200
      ORDER BY owed DESC, untold DESC, place`,
  );
  const [{ rows }, banned] = await Promise.all([orders, readBannedCoinNames(reader, BANNED_LIMIT)]);
  return publicJson({
    orders: rows.map((row) => ({ ...row, due: row.untold && row.refund_announced })).map((row) => ({
      order_id: row.id,
      name: row.name,
      coin_key: row.coin_key,
      buyer: row.buyer_address,
      // Two names, so an admin page left open since names cost USDC cannot show SUI as USDC.
      ...(row.currency === "SUI" ? { price_mist: row.amount_units } : { price_units: row.amount_units }),
      state: row.state,
      digest: row.digest,
      started_at: row.started_at?.toISOString() ?? null,
      ends_at: row.ends_at?.toISOString() ?? null,
      revoked_reason: row.revoked_reason,
      assigned_by: row.assigned_by,
      payment_status: row.payment_status,
      // Never true once closed: the admin website shows it as money to send, and a second operator would.
      owes_attention: row.owed,
      /** Closed for a refund whose money is not known to be sent, by whom `refund_note` says. */
      refund_due: row.due,
      /** Closed as refunded before, and no transaction shows it: nobody else's refund to this buyer can be recorded until one does. */
      refund_transaction_missing: row.untold && !row.refund_announced,
      refunded_at: row.refunded_at?.toISOString() ?? null,
      // The admin website shows a closed order as refunded, with this note.
      refund_note: row.untold ? `${row.refund_announced ? "Not sent yet" : "Transaction missing"}: ${row.refund_note}` : row.refund_note,
      refund_digest: row.refund_digest,
      /** What a correction names in `replaces`. */
      refund_record: row.refund_digest === null ? null : row.refund_record,
    })),
    banned: banned.map((ban) => ({ name: ban.name, reason: ban.reason, banned_at: ban.bannedAt.toISOString() })),
  }, { headers: HEADERS });
}

/** One change to the banned list and its `social_operator_log` row. */
async function changeBan(
  transaction: TransactionContext,
  request: Readonly<{ name: string; banned: boolean; reason: string; now: Date }>,
): Promise<"changed" | "unchanged" | "in_use"> {
  const { name, banned, reason, now } = request;
  const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
  if (banned) {
    const answer = await banCoinName(orders, { name, reason, now });
    if (answer !== "banned") return answer === "in_use" ? answer : "unchanged";
  } else if (!await unbanCoinName(orders, name)) return "unchanged";
  await appendSocialOperatorLog(transaction.forModule("social"), ADMIN_CONSOLE_OPERATOR, {
    action: banned ? "coin_name.ban" : "coin_name.unban", target: name, before: { banned: !banned }, after: { banned },
  }, reason);
  return "changed";
}

async function setBan(pool: Pool, body: Readonly<{ action: "ban" | "unban"; name: string; reason: string }>, now: Date): Promise<Response> {
  const { name, reason } = body;
  const banned = body.action === "ban";
  if (banned && (isReservedCoinName(name) || !isCleanCoinName(name))) return invalid("Blast already blocks that name, so nobody can buy it.");
  const answer = await withTransaction(pool, (transaction) => changeBan(transaction, { name, banned, reason, now }), { label: `admin.coin_name_${body.action}` });
  if (answer === "in_use") return conflict("Someone has that name now. Remove it from the list of names, and ban it there.");
  if (answer === "changed") recordMetric("admin.coin_name", { action: body.action, operator: "admin-console", name });
  return publicJson({ name, banned, changed: answer === "changed" }, { headers: HEADERS });
}

type Action<Name extends z.output<typeof actionSchema>["action"]> = Extract<z.output<typeof actionSchema>, { action: Name }>;

const refundMetric = (action: string, order: Readonly<{ order_id: string; name: string; coin_key: string }>, detail: Readonly<Record<string, string>>) =>
  recordMetric("admin.coin_name", { action, operator: "admin-console", order: order.order_id, name: order.name, coin: order.coin_key, ...detail });

const NOT_OWED = "That order isn't owed a refund, so send no money: only a successful payment that didn't get its name is, once.";

type Close = (transaction: TransactionContext) => ReturnType<typeof closeCoinNameForRefund>;

/** One operator takes on sending the money: the order closes, or its refund is opened again. */
async function takeOnRefund(pool: Pool, { order_id: id, note, claim, replaces }: Action<"refund">, now: Date): Promise<Response> {
  const taken = await withTransaction(pool, async (transaction) => {
    const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
    const claimed = await claimRefund(transaction, { id, claim, replaces, now }, async () => await closeCoinNameForRefund(orders, { id, note, due: true, now }) !== null);
    return claimed === "claimed" ? { order: await noteCoinNameRefund(orders, id, note) } : claimed;
  }, { label: "admin.coin_name_refund" });
  if (!taken) return invalid(NOT_OWED);
  if ("code" in taken) return publicJson({ error: { code: taken.code, message: taken.message } }, { status: taken.status, headers: HEADERS });
  refundMetric("refund", taken.order, { note, ...(replaces && { replaces }) });
  return publicJson({ refund: taken.order }, { headers: HEADERS });
}

/**
 * Closes an order whose money was sent before. A transaction named in the note is
 * checked first, and recorded with it, or nothing changes. Without one the order is
 * closed and stays on the list for its transaction.
 */
async function closeRefunded(pool: Pool, { order_id: id, note }: Action<"refunded">, now: Date, paid: typeof refundPayment): Promise<Response> {
  const close: Close = (transaction) => closeCoinNameForRefund(transaction.forModule("launchpad-coin-names"), { id, note, due: false, now });
  const digest = note.split(/[^0-9A-Za-z]+/).findLast(isValidTransactionDigest);
  if (digest) {
    const recorded = await recordCoinNameRefund(pool, { id, digest, now }, paid, close);
    return recorded ? recordedAnswer("refunded", recorded, { digest }) : invalid(NOT_OWED);
  }
  const closed = await withTransaction(pool, async (transaction) => {
    // Not while a payment to the same buyer is being recorded for another order: it may be this one's.
    await oneRefundAtATime(transaction);
    return close(transaction);
  }, { label: "admin.coin_name_refunded" });
  if (!closed) return invalid(NOT_OWED);
  refundMetric("refunded", closed, { note });
  return publicJson({ refunded: closed }, { headers: HEADERS });
}

/** With `close` the order is still open, and closes only together with the record. */
const recordCoinNameRefund = (pool: Pool, request: Parameters<typeof recordRefundPayment>[1], paid: typeof refundPayment, close?: Close) => recordRefundPayment(
  pool, request, (transaction) => readCoinNameRefund(transaction.forModule("launchpad-coin-names"), request.id, close === undefined), paid,
  close && (async (transaction) => await close(transaction) !== null),
);

function recordedAnswer(action: "refund_sent" | "refunded", recorded: NonNullable<Awaited<ReturnType<typeof recordCoinNameRefund>>>, detail: Readonly<Record<string, string>>): Response {
  if ("problem" in recorded) return publicJson({ error: { code: recorded.problem.code, message: recorded.problem.message } }, { status: recorded.problem.status, headers: HEADERS });
  refundMetric(action, recorded.owed.order, detail);
  return publicJson({ [action]: recorded.owed.order }, { headers: HEADERS });
}

/** Records the transaction that sent the money, once Sui says that it did. */
async function recordRefund(pool: Pool, { order_id: id, digest, claim, replaces }: Action<"refund_sent">, now: Date, paid: typeof refundPayment): Promise<Response> {
  const recorded = await recordCoinNameRefund(pool, { id, digest, claim, replaces, now }, paid);
  if (!recorded) return invalid("Nothing changed. That order was never closed: close it first, and send no money before.");
  return recordedAnswer("refund_sent", recorded, { digest, ...(replaces && { replaces }) });
}

async function act(request: Request, pool: Pool, paid: typeof refundPayment): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return publicJson({ error: { code: "CONTENT_TYPE_INVALID", message: "Expected JSON." } }, { status: 415, headers: HEADERS });
  }
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const owner = parsed.error.issues.find(({ code, path }) => code === "custom" && path[0] === "owner");
    return invalid(owner?.message ?? "Send a revoke (order id and a note), a refund (order id, a note and a claim, a random id you keep; with the refund_record it replaces when its transaction was another order's), a refunded (order id and a note), a refund_sent (order id, the digest and your claim, or the refund_record it replaces to correct a mistake), an assign (name, coin, owner wallet and a note), or a ban or unban (name and a reason).");
  }
  const body = parsed.data;
  const now = new Date();
  if (body.action === "ban" || body.action === "unban") return setBan(pool, body, now);
  if (body.action === "revoke") {
    const revoked = await withTransaction(pool, async (transaction) => {
      const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
      const order = await revokeCoinName(orders, { id: body.order_id, reason: body.reason, now });
      if (order && body.ban) await changeBan(transaction, { name: order.name, banned: true, reason: body.reason, now });
      return order;
    }, { label: "admin.coin_name_revoke" });
    if (!revoked) return invalid("That name is not live, so there is nothing to revoke.");
    recordMetric("admin.coin_name", { action: "revoke", operator: "admin-console", order: revoked.order_id, name: revoked.name, coin: revoked.coin_key, reason: body.reason });
    return publicJson({ revoked }, { headers: HEADERS });
  }
  if (body.action === "refund") return takeOnRefund(pool, body, now);
  if (body.action === "refunded") return closeRefunded(pool, body, now, paid);
  if (body.action === "refund_sent") return recordRefund(pool, body, now, paid);
  // Stored under the key the coin page reads, so the page shows the name.
  const coin = await coinNameCoin(body.coin_key, now.getTime());
  if (coin === null) return invalid("Blast doesn't know that coin. Paste its coin type, or a presale's ID.");
  const grant = await withTransaction(pool, async (transaction) => {
    const orders: CoinNameOrders = transaction.forModule("launchpad-coin-names");
    return assignCoinName(orders, {
      name: body.name, coinKey: coin.key, owner: normalizeSuiAddress(body.owner),
      days: body.days, assignedBy: body.note, now,
    });
  }, { label: "admin.coin_name_assign" });
  if (grant.status === "refused") {
    return conflict(grant.reason === "name_banned" ? "That name is banned. Allow it again first." : "That name is taken. Remove it first.");
  }
  recordMetric("admin.coin_name", { action: "assign", operator: "admin-console", order: grant.order.order_id, name: grant.order.name, coin: grant.order.coin_key, days: body.days, note: body.note });
  return publicJson({ assigned: grant.order }, { headers: HEADERS });
}

/** Private operator capability; the admin website keeps the bearer server-side. */
export function createAdminCoinNamesRoute(pool: () => Pool, paid: typeof refundPayment = refundPayment) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === "GET") return await list(pool());
      if (request.method === "POST") return await act(request, pool(), paid);
      return publicJson(
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." } },
        { status: 405, headers: { ...HEADERS, Allow: "GET, POST" } },
      );
    } catch {
      return publicJson(
        { error: { code: "ADMIN_UNAVAILABLE", message: "Coin names are unavailable. Refresh to read them again." } },
        { status: 503, headers: HEADERS },
      );
    }
  };
}
