import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppChain, AppOrder, AppSide, AppStepKind, AppStepState, AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";

import type { AppPerpAction, AppPerpStepKind, AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";

import { DOLLAR_ASSETS, type BuiltTransaction, type SignedTransaction } from "./chains.ts";
import { hasEnded, orderStatus } from "./machine.ts";

type Social = ModuleTransaction<"social">;

/**
 * What one step asks its chain for. Whole amounts as text, because it is stored as JSON. `ownAtoms` is what it takes from
 * the wallet as it stands: all of it for a first step, and for a later one only what it adds to the money that arrives.
 */
export type StepAsk = Readonly<{ chain: AppChain; walletId: string; sender: string; ownAtoms: string; blastCostUsd: string; contractsVersion: number }> & (
  | Readonly<{ kind: "move"; toChain: AppChain; recipient: string; minArriveAtoms: string }>
  | Readonly<{ kind: "buy" | "sell"; assetId: string; payAssetId: string; minReceiveAtoms: string; slippageBps: number; feeBps: number }>
  | Readonly<{ kind: "send"; recipient: string; payAssetId: string }>
  | PerpStepAsk
);
/** A perps step. `plan` is the action's own, whole, so what is built is what was priced. */
export type PerpStepAsk = Readonly<{ kind: AppPerpStepKind; venue: AppPerpVenue; action: AppPerpAction; plan: Readonly<Record<string, unknown>>; payAssetId: string; minReceiveAtoms: string }>;
export type PerpShownOrder = NonNullable<AppOrder["perp"]>;
/** What the venue said in the end, over what was shown before. */
export type PerpResult = Partial<PerpShownOrder> & Readonly<{ take_back_from_ms?: number }>;

export type OrderFees = Readonly<{
  blast: Readonly<{ bps: number; usd: string }>;
  moving: Readonly<{ usd: string; max_usd: string }>;
  network: Readonly<{ usd: string; payer: "blast" }>;
  launchpad: Readonly<{ bps: number; usd: string }> | null;
  creator: Readonly<{ bps: number; usd: string }> | null;
}>;
export type Accepted = Readonly<{ min_atoms: string | null; min_usd: string | null; slippage_bps: number | null; fees: OrderFees }>;

/** The price as the person tapped it: what the order answers for good, whatever the coin or our settings become. */
export type OrderTerms = Readonly<{
  asset: Readonly<{ asset_id: string; chain: AppChain; kind: "meme" | "coin" | "stock"; symbol: string; decimals: number }>;
  /** Shares per token of a stock that splits or pays dividends. */
  multiplier: string | null;
  spendUsd: string | null;
  accepted: Accepted;
  /** Of a perps order. */
  perp?: PerpShownOrder;
}>;

export type StepRow = Readonly<{
  step: number;
  attempt: number;
  kind: AppStepKind;
  chain: AppChain;
  toChain: AppChain | null;
  state: AppStepState;
  reason: AppStopReason | null;
  ask: StepAsk;
  /** Of a second try only: the price it was accepted at. */
  accepted: Accepted | null;
  requestDigest: Buffer | null;
  payAssetId: string;
  payAtoms: bigint;
  built: BuiltTransaction | null;
  builds: number;
  /** After this, the bytes are useless. */
  approveByMs: number | null;
  /** After this, we stop asking the person. */
  signUntilMs: number | null;
  signed: SignedTransaction | null;
  approvedAtMs: number | null;
  transactionId: string | null;
  receivedAtoms: bigint | null;
  result: PerpResult | null;
}>;

export type OrderRow = Readonly<{
  orderId: string;
  accountId: string;
  side: AppSide;
  assetId: string;
  requestDigest: Buffer;
  terms: OrderTerms;
  open: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  steps: readonly StepRow[];
}>;

const ms = (column: string) => `floor(extract(epoch FROM ${column}) * 1000)::bigint`;
const ORDER_COLUMNS = `o.order_id, o.account_id, o.side, o.asset_id, o.request_digest, o.terms, o.open,
  ${ms("o.created_at")} AS created_ms, ${ms("o.updated_at")} AS updated_ms`;

type RawOrder = {
  order_id: string; account_id: string; side: AppSide; asset_id: string; request_digest: Buffer; terms: OrderTerms; open: boolean;
  created_ms: string; updated_ms: string;
};
type RawStep = {
  order_id: string; step: number; attempt: number; kind: AppStepKind; chain: AppChain; to_chain: AppChain | null; state: AppStepState;
  reason: AppStopReason | null; ask: { ask: StepAsk; accepted: Accepted | null }; request_digest: Buffer | null; pay_asset_id: string; pay_atoms: string;
  built: ReturnType<typeof builtToJson> | null; builds: number; approve_by_ms: string | null; sign_until_ms: string | null; reference: string | null;
  sendable: Buffer | null; approved_ms: string | null; transaction_id: string | null; received_atoms: string | null; result: PerpResult | null;
};

function builtToJson(built: BuiltTransaction) {
  return {
    payload: built.payload,
    approveByMs: built.approveByMs,
    settledByMs: built.settledByMs,
    builtAtMs: built.builtAtMs,
    facts: built.facts,
    pay: { assetId: built.pay.assetId, atoms: built.pay.atoms.toString() },
    receive: { ...built.receive, minAtoms: built.receive.minAtoms.toString() },
  };
}

function stepOf(row: RawStep): StepRow {
  const optional = (value: string | null) => (value === null ? null : Number(value));
  return {
    step: row.step, attempt: row.attempt, kind: row.kind, chain: row.chain, toChain: row.to_chain, state: row.state, reason: row.reason,
    ask: row.ask.ask, accepted: row.ask.accepted, requestDigest: row.request_digest, payAssetId: row.pay_asset_id, payAtoms: BigInt(row.pay_atoms),
    built: row.built && {
      ...row.built,
      pay: { ...row.built.pay, atoms: BigInt(row.built.pay.atoms) },
      receive: { ...row.built.receive, minAtoms: BigInt(row.built.receive.minAtoms) },
    },
    builds: row.builds, approveByMs: optional(row.approve_by_ms), signUntilMs: optional(row.sign_until_ms),
    signed: row.reference === null ? null : { reference: row.reference, sendable: new Uint8Array(row.sendable!) },
    approvedAtMs: optional(row.approved_ms), transactionId: row.transaction_id,
    receivedAtoms: row.received_atoms === null ? null : BigInt(row.received_atoms),
    result: row.result,
  };
}

async function withSteps(db: ReadableDatabase, orders: readonly RawOrder[]): Promise<OrderRow[]> {
  if (orders.length === 0) return [];
  const { rows } = await db.read<RawStep>(`
    SELECT order_id, step, attempt, kind, chain, to_chain, state, reason, ask, request_digest, pay_asset_id, pay_atoms, built, builds,
      ${ms("approve_by")} AS approve_by_ms, ${ms("sign_until")} AS sign_until_ms, reference, sendable, ${ms("approved_at")} AS approved_ms,
      transaction_id, received_atoms, result
    FROM social_app_order_steps WHERE order_id = ANY($1) ORDER BY step, attempt`, [orders.map((order) => order.order_id)]);
  return orders.map((order) => ({
    orderId: order.order_id, accountId: order.account_id, side: order.side, assetId: order.asset_id, requestDigest: order.request_digest,
    terms: order.terms, open: order.open, createdAtMs: Number(order.created_ms), updatedAtMs: Number(order.updated_ms),
    steps: rows.filter((step) => step.order_id === order.order_id).map(stepOf),
  }));
}

export async function readOrder(db: ReadableDatabase, orderId: string, accountId?: string): Promise<OrderRow | null> {
  const { rows } = await db.read<RawOrder>(`SELECT ${ORDER_COLUMNS} FROM social_app_orders o
    WHERE o.order_id = $1 AND ($2::uuid IS NULL OR o.account_id = $2)`, [orderId, accountId ?? null]);
  return (await withSteps(db, rows))[0] ?? null;
}

/** The order, with its row held until the transaction ends. Every change to an order goes through this. */
export async function lockOrder(social: Social, orderId: string): Promise<OrderRow | null> {
  const { rows } = await social.read<RawOrder>(`SELECT ${ORDER_COLUMNS} FROM social_app_orders o WHERE o.order_id = $1 FOR UPDATE`, [orderId]);
  return (await withSteps(social, rows))[0] ?? null;
}

/** A person's unfinished orders at one venue, with their rows held. */
export async function openPerpOrders(social: Social, accountId: string, venue: AppPerpVenue): Promise<readonly OrderRow[]> {
  const { rows } = await social.read<RawOrder>(`SELECT ${ORDER_COLUMNS} FROM social_app_orders o
    WHERE o.account_id = $1 AND o.open AND o.terms -> 'perp' ->> 'venue' = $2 ORDER BY o.order_id FOR UPDATE`, [accountId, venue]);
  return withSteps(social, rows);
}

export type OrderCursor = Readonly<{ createdAtMs: number; orderId: string }>;

/** Newest first. Open ones come all at once: there are never many. */
export async function listOrders(
  db: ReadableDatabase, accountId: string, page: Readonly<{ open: boolean; limit: number; after: OrderCursor | null }>,
): Promise<OrderRow[]> {
  // The cursor is a whole millisecond, so rows compare by theirs too.
  const { rows } = await db.read<RawOrder>(`SELECT ${ORDER_COLUMNS} FROM social_app_orders o
    WHERE o.account_id = $1 AND (NOT $2 OR o.open)
      AND ($3::bigint IS NULL OR (date_trunc('milliseconds', o.created_at), o.order_id) < (to_timestamp($3::bigint / 1000.0), $4::uuid))
    ORDER BY date_trunc('milliseconds', o.created_at) DESC, o.order_id DESC LIMIT $5`,
    [accountId, page.open, page.after?.createdAtMs ?? null, page.after?.orderId ?? null, page.limit]);
  return withSteps(db, rows);
}

/** What open orders still hold of one coin on one chain: every step that may still take it. */
export async function heldAtoms(db: ReadableDatabase, accountId: string, payAssetId: string): Promise<Readonly<{ atoms: bigint; orderId: string | null }>> {
  const { rows: [row] } = await db.read<{ atoms: string; order_id: string | null }>(`
    SELECT COALESCE(sum(s.pay_atoms), 0)::text AS atoms, (array_agg(s.order_id ORDER BY s.created_at DESC))[1] AS order_id
    FROM social_app_order_steps s JOIN social_app_orders o ON o.order_id = s.order_id AND o.open
    WHERE o.account_id = $1 AND s.pay_asset_id = $2 AND s.pay_atoms > 0 AND s.state IN ('waiting', 'approve', 'sent', 'checking')`, [accountId, payAssetId]);
  return { atoms: BigInt(row!.atoms), orderId: row!.order_id };
}

/**
 * What this person's other orders do with the same coins. Transactions over one coin object cannot both run, so a second
 * one is built after the first. `sending`: one was approved after `sendingSinceMs` and has no result yet. `moved`: one
 * was approved or ended after `sinceMs`, so bytes built then may name coins that changed.
 */
export async function rivalsOf(
  db: ReadableDatabase, ask: Readonly<{ accountId: string; orderId: string; payAssetId: string; sinceMs: number; sendingSinceMs: number }>,
): Promise<Readonly<{ sending: boolean; moved: boolean }>> {
  const { rows: [row] } = await db.read<{ sending: boolean | null; moved: boolean | null }>(`
    SELECT bool_or(s.state = 'sent' AND s.approved_at >= to_timestamp($5::bigint / 1000.0)) AS sending,
      bool_or(greatest(s.approved_at, s.settled_at) >= to_timestamp($4::bigint / 1000.0)) AS moved
    FROM social_app_order_steps s JOIN social_app_orders o ON o.order_id = s.order_id
    WHERE o.account_id = $1 AND o.order_id <> $2 AND s.pay_asset_id = $3 AND s.pay_atoms > 0 AND s.approved_at IS NOT NULL
      AND (o.open OR o.updated_at >= to_timestamp($4::bigint / 1000.0))`,
    [ask.accountId, ask.orderId, ask.payAssetId, ask.sinceMs, ask.sendingSinceMs]);
  return { sending: row?.sending ?? false, moved: row?.moved ?? false };
}

/** Holds the person's account until the transaction ends, so their orders take turns. False when it is deleted. */
export async function lockAccount(social: Social, accountId: string): Promise<boolean> {
  const { rows } = await social.read("SELECT 1 FROM social_accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE", [accountId]);
  return rows.length > 0;
}

/** What this person's orders cost Blast since a time, in millionths of a dollar. An unsigned one that ended cost nothing. */
export async function blastCostSince(db: ReadableDatabase, accountId: string, sinceMs: number): Promise<bigint> {
  const { rows: [row] } = await db.read<{ cost: string }>(`
    SELECT COALESCE(sum(s.blast_cost), 0)::text AS cost FROM social_app_order_steps s JOIN social_app_orders o ON o.order_id = s.order_id
    WHERE o.account_id = $1 AND s.created_at >= to_timestamp($2::bigint / 1000.0) AND (s.approved_at IS NOT NULL OR o.open)`, [accountId, sinceMs]);
  return BigInt(row!.cost);
}

export const payAssetOf = (ask: StepAsk): string => (ask.kind === "move" ? DOLLAR_ASSETS[ask.chain] : ask.payAssetId);

export async function insertStep(
  social: Social, orderId: string, step: number, attempt: number, ask: StepAsk,
  again: Readonly<{ accepted: Accepted; requestDigest: Buffer }> | null = null,
): Promise<void> {
  await social.write("social_app_order_steps", `
    INSERT INTO social_app_order_steps (order_id, step, attempt, kind, chain, to_chain, ask, request_digest, pay_asset_id, pay_atoms, blast_cost)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [orderId, step, attempt, ask.kind, ask.chain, ask.kind === "move" ? ask.toChain : null,
      JSON.stringify({ ask, accepted: again?.accepted ?? null }), again?.requestDigest ?? null, payAssetOf(ask), ask.ownAtoms, ask.blastCostUsd]);
}

/** False when the id or the price made an order already, whoever asks. */
export async function insertOrder(
  social: Social,
  order: Readonly<{ orderId: string; accountId: string; side: AppSide; assetId: string; requestDigest: Buffer; terms: OrderTerms }>,
): Promise<boolean> {
  const { rowCount } = await social.write("social_app_orders", `
    INSERT INTO social_app_orders (order_id, account_id, side, asset_id, request_digest, terms) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT DO NOTHING`,
    [order.orderId, order.accountId, order.side, order.assetId, order.requestDigest, JSON.stringify(order.terms)]);
  return rowCount === 1;
}

/** Stores what changed in one step of a locked order, and closes or opens the order to match its steps. */
export async function saveStep(social: Social, order: OrderRow, next: StepRow, lookAgainMs: number): Promise<OrderRow> {
  const settled = hasEnded(next);
  await social.write("social_app_order_steps", `
    UPDATE social_app_order_steps SET state = $4, reason = $5, pay_atoms = $6, built = $7, builds = $8,
      approve_by = to_timestamp($9::bigint / 1000.0), sign_until = to_timestamp($10::bigint / 1000.0), reference = $11, sendable = $12,
      approved_at = to_timestamp($13::bigint / 1000.0), transaction_id = $14, received_atoms = $15, result = $17,
      settled_at = CASE WHEN $16 THEN now() END
    WHERE order_id = $1 AND step = $2 AND attempt = $3`,
    [order.orderId, next.step, next.attempt, next.state, next.reason, next.payAtoms.toString(), next.built && JSON.stringify(builtToJson(next.built)),
      next.builds, next.approveByMs, next.signUntilMs, next.signed?.reference ?? null, next.signed && Buffer.from(next.signed.sendable),
      next.approvedAtMs, next.transactionId, next.receivedAtoms?.toString() ?? null, settled, next.result && JSON.stringify(next.result)]);
  const steps = order.steps.map((step) => (step.step === next.step && step.attempt === next.attempt ? next : step));
  return saveOpen(social, { ...order, steps }, lookAgainMs);
}

export async function saveOpen(social: Social, order: OrderRow, lookAgainMs: number): Promise<OrderRow> {
  const open = !orderStatus(order.side, order.steps).final;
  const { rows: [row] } = await social.write<{ updated_ms: string }>("social_app_orders", `
    UPDATE social_app_orders SET open = $2, next_look_at = now() + $3 * interval '1 millisecond', updated_at = now()
    WHERE order_id = $1 RETURNING ${ms("updated_at")} AS updated_ms`, [order.orderId, open, lookAgainMs]);
  return { ...order, open, updatedAtMs: Number(row!.updated_ms) };
}

/** Takes the turn to look at an order on its chain. Null when it is closed or somebody just did. */
export async function claimOrder(social: Social, orderId: string, holdMs: number, accountId?: string): Promise<OrderRow | null> {
  const { rows } = await social.write<RawOrder>("social_app_orders", `
    UPDATE social_app_orders o SET next_look_at = now() + $2 * interval '1 millisecond' 
    WHERE o.order_id = $1 AND o.open AND o.next_look_at <= now() AND ($3::uuid IS NULL OR o.account_id = $3)
    RETURNING ${ORDER_COLUMNS}`, [orderId, holdMs, accountId ?? null]);
  return (await withSteps(social, rows))[0] ?? null;
}

/** Open orders nobody has looked at for a while: their app is closed. */
export async function dueOrders(db: ReadableDatabase, idleMs: number, limit: number): Promise<string[]> {
  const { rows } = await db.read<{ order_id: string }>(`
    SELECT order_id FROM social_app_orders WHERE open AND next_look_at <= now() - $1 * interval '1 millisecond' ORDER BY next_look_at LIMIT $2`, [idleMs, limit]);
  return rows.map((row) => row.order_id);
}

/** A person's limit orders with the margin that each one put in. Also of one whose end is not known: it may still wait. */
export async function limitOrdersOf(db: ReadableDatabase, accountId: string): Promise<readonly Readonly<{ orderId: string; spend: bigint }>[]> {
  const { rows } = await db.read<{ order_id: string; spend: string | null }>(`
    SELECT o.order_id, s.ask->'ask'->'plan'->>'spend' AS spend FROM social_app_orders o JOIN social_app_order_steps s ON s.order_id = o.order_id AND s.approved_at IS NOT NULL
    WHERE o.account_id = $1 AND o.side = 'perp_limit' AND s.state <> 'failed' AND o.created_at > now() - interval '60 days' ORDER BY o.created_at DESC LIMIT 1000`, [accountId]);
  return rows.map(({ order_id: orderId, spend }) => ({ orderId, spend: BigInt(spend ?? "0") }));
}

export type PerpAccountRow = Readonly<{ venue: AppPerpVenue; accountId: string; keyId: string; number: string | null; initialSharedVersion: string; orderId: string; transactionId: string; bytes: Buffer; signature: Buffer }>;

/** Keeps the account that a transaction of ours made. The first record stays. */
export async function insertPerpAccount(social: Social, person: string, row: PerpAccountRow): Promise<void> {
  await social.write("social_app_perp_accounts", `
    INSERT INTO social_app_perp_accounts (venue, venue_account, account_id, key_id, number, initial_shared_version, order_id, transaction_id, bytes, signature)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING`,
    [row.venue, row.accountId, person, row.keyId, row.number, row.initialSharedVersion, row.orderId, row.transactionId, row.bytes, row.signature]);
}

/** The venues where a transaction of this person has landed, also when the account that it made could not be kept. */
export async function perpVenuesOf(db: ReadableDatabase, person: string): Promise<readonly AppPerpVenue[]> {
  const { rows } = await db.read<{ venue: AppPerpVenue }>(`
    SELECT DISTINCT o.terms -> 'perp' ->> 'venue' AS venue FROM social_app_orders o JOIN social_app_order_steps s ON s.order_id = o.order_id AND s.kind = 'perp_trade' AND s.approved_at IS NOT NULL
    WHERE o.account_id = $1 AND o.side LIKE 'perp\\_%'`, [person]);
  return rows.map(({ venue }) => venue);
}

export async function perpAccountsOf(db: ReadableDatabase, person: string): Promise<readonly PerpAccountRow[]> {
  const { rows } = await db.read<{
    venue: AppPerpVenue; venue_account: string; key_id: string; number: string | null; initial_shared_version: string; order_id: string; transaction_id: string; bytes: Buffer; signature: Buffer;
  }>(`SELECT venue, venue_account, key_id, number, initial_shared_version, order_id, transaction_id, bytes, signature FROM social_app_perp_accounts WHERE account_id = $1 ORDER BY created_at`, [person]);
  return rows.map((row) => ({
    venue: row.venue, accountId: row.venue_account, keyId: row.key_id, number: row.number, initialSharedVersion: row.initial_shared_version, orderId: row.order_id, transactionId: row.transaction_id,
    bytes: row.bytes, signature: row.signature,
  }));
}

/** The orders that ended with a stop on an account that nobody could read then. The worker can't find such a stop without it. */
export async function stopsWithoutAccount(db: ReadableDatabase, limit: number): Promise<readonly string[]> {
  const { rows } = await db.read<{ order_id: string }>(`
    SELECT p.order_id FROM social_app_perp_stops p
    JOIN social_app_orders o ON o.order_id = p.order_id AND NOT o.open
    JOIN social_app_order_steps s ON s.order_id = p.order_id AND s.kind = 'perp_trade' AND s.state = 'done' AND s.transaction_id IS NOT NULL
    WHERE p.venue_account IS NULL AND p.created_at > now() - interval '31 days'
      AND NOT EXISTS (SELECT 1 FROM social_app_perp_accounts a WHERE a.order_id = p.order_id AND a.venue = 'aftermath')
    ORDER BY random() LIMIT $1`, [limit]);
  return rows.map(({ order_id }) => order_id);
}

/** A stop's values, by the hash that stands on Sui. */
export type PerpStop = Readonly<{ hash: string; ticket: Readonly<Record<string, unknown>>; /** Null when the same transaction makes it. */ perpsAccount: string | null }>;

export async function insertPerpStop(social: Social, orderId: string, person: string, { hash, ticket, perpsAccount }: PerpStop): Promise<void> {
  await social.write("social_app_perp_stops", "INSERT INTO social_app_perp_stops (hash, order_id, account_id, ticket, venue_account) VALUES ($1, $2, $3, $4, $5)", [Buffer.from(hash, "hex"), orderId, person, JSON.stringify(ticket), perpsAccount]);
}

/** The values behind these hashes, for the stops that the app made. */
export async function perpStopsOf(db: ReadableDatabase, hashes: readonly string[]): Promise<readonly Omit<PerpStop, "perpsAccount">[]> {
  const { rows } = await db.read<{ hash: Buffer; ticket: PerpStop["ticket"] }>("SELECT hash, ticket FROM social_app_perp_stops WHERE hash = ANY($1)", [hashes.map((hash) => Buffer.from(hash, "hex"))]);
  return rows.map(({ hash, ticket }) => ({ hash: hash.toString("hex"), ticket }));
}

/** What the app says about a stop besides its values. The worker that runs the stops writes all of it but `madeIn`. */
export type StopRecord = Readonly<{
  /** The transaction that put it on Sui. */
  madeIn: string | null;
  /** When the worker last had fresh prices and could pay, or null while it hasn't seen this stop on Sui. */
  watchedAtMs: number | null; reachedAtMs: number | null; problem: "no_liquidity" | "venue_paused" | "refused" | "unknown" | null;
}>;
export async function stopRecordsOf(db: ReadableDatabase, hashes: readonly string[]): Promise<ReadonlyMap<string, StopRecord>> {
  const { rows } = await db.read<{ hash: Buffer; transaction_id: string | null; watched_at: Date | null; reached_at: Date | null; problem: StopRecord["problem"] }>(`
    SELECT p.hash, s.transaction_id, CASE WHEN r.hash IS NOT NULL THEN w.watched_at END AS watched_at, r.reached_at, r.problem FROM social_app_perp_stops p
    LEFT JOIN social_app_order_steps s ON s.order_id = p.order_id AND s.step = 1
    LEFT JOIN social_app_perp_stop_runs r ON r.hash = p.hash AND r.ended IS NULL
    LEFT JOIN social_app_perp_stop_service w ON w.executor = p.ticket ->> 'executor'
    WHERE p.hash = ANY($1)`, [hashes.map((hash) => Buffer.from(hash, "hex"))]);
  return new Map(rows.map((row) => [row.hash.toString("hex"), {
    madeIn: row.transaction_id, watchedAtMs: row.watched_at?.getTime() ?? null, reachedAtMs: row.reached_at?.getTime() ?? null, problem: row.problem,
  }]));
}

/** A stop that ran and could not close all of its position, until the person does something in that market. */
export type PartlyStopped = Readonly<{ accountId: string; marketId: string; direction: "long" | "short"; atMs: number }>;
export async function partlyStoppedOf(db: ReadableDatabase, accountIds: readonly string[]): Promise<readonly PartlyStopped[]> {
  const { rows } = await db.read<{ account: string; market: string; direction: "long" | "short"; ended_at: Date }>(`
    SELECT coalesce(p.venue_account, a.venue_account) AS account, p.ticket ->> 'market' AS market, p.ticket ->> 'direction' AS direction, r.ended_at
    FROM social_app_perp_stop_runs r JOIN social_app_perp_stops p ON p.hash = r.hash
    LEFT JOIN social_app_perp_accounts a ON a.order_id = p.order_id AND a.venue = 'aftermath'
    WHERE r.left_part AND coalesce(p.venue_account, a.venue_account) = ANY($1) AND NOT EXISTS (
      SELECT 1 FROM social_app_orders o JOIN social_app_order_steps s ON s.order_id = o.order_id AND s.transaction_id IS NOT NULL
      WHERE o.account_id = p.account_id AND o.created_at > r.ended_at AND o.terms -> 'perp' ->> 'market_id' = 'aftermath:' || (p.ticket ->> 'market'))
    ORDER BY r.ended_at DESC`, [accountIds]);
  return rows.map(({ account, market, direction, ended_at }) => ({ accountId: account, marketId: market, direction, atMs: ended_at.getTime() }));
}

export type OwnClose = Readonly<{ orderId: string; /** It also opened the other way. */ flips: boolean; transactionId: string | null; /** At Parchment, where the venue closes in a transaction of its own. */ positionId: string | null; approvedAtMs: number; settledAtMs: number | null; profitUsd: string | null }>;
/** The person's own closes behind these transactions and Parchment positions. */
export async function ownClosesOf(db: ReadableDatabase, person: string, transactionIds: readonly string[], positionIds: readonly string[]): Promise<readonly OwnClose[]> {
  const { rows } = await db.read<{ order_id: string; side: string; transaction_id: string | null; position_id: string | null; approved_ms: string; settled_ms: string | null; profit: string | null }>(`
    SELECT o.order_id, o.side, s.transaction_id, s.result ->> 'position_id' AS position_id, ${ms("s.approved_at")} AS approved_ms, ${ms("s.settled_at")} AS settled_ms, s.result -> 'closing' ->> 'profit_usd' AS profit
    FROM social_app_orders o JOIN social_app_order_steps s ON s.order_id = o.order_id AND s.kind = 'perp_trade' AND s.approved_at IS NOT NULL AND s.state <> 'failed'
    WHERE o.account_id = $1 AND o.side IN ('perp_close', 'perp_flip') AND (s.transaction_id = ANY($2) OR s.result ->> 'position_id' = ANY($3))`, [person, transactionIds, positionIds]);
  return rows.map((row) => ({
    orderId: row.order_id, flips: row.side === "perp_flip", transactionId: row.transaction_id, positionId: row.position_id, approvedAtMs: Number(row.approved_ms), settledAtMs: row.settled_ms === null ? null : Number(row.settled_ms), profitUsd: row.profit,
  }));
}

export type RanStop = Readonly<{ transactionIds: readonly string[]; reached: "stop_loss" | "take_profit"; reachedAtMs: number; ticket: PerpStop["ticket"] }>;
/** The person's stops that ran in one of these transactions. */
export async function ranStopsOf(db: ReadableDatabase, person: string, transactionIds: readonly string[]): Promise<readonly RanStop[]> {
  const { rows } = await db.read<{ transaction_ids: string[]; reached: RanStop["reached"]; reached_at: Date; ticket: PerpStop["ticket"] }>(`
    SELECT r.transaction_ids, r.reached, r.reached_at, p.ticket FROM social_app_perp_stops p JOIN social_app_perp_stop_runs r ON r.hash = p.hash
    WHERE p.account_id = $1 AND r.ended = 'ran' AND r.reached IS NOT NULL AND r.transaction_ids && $2::text[]`, [person, transactionIds]);
  return rows.map((row) => ({ transactionIds: row.transaction_ids, reached: row.reached, reachedAtMs: row.reached_at.getTime(), ticket: row.ticket }));
}
