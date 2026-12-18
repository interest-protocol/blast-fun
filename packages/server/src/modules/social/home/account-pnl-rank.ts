import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";

/**
 * Whether blast-infra's all-time PnL ranking (Release C: `chain_read_v1.account_pnl_rank` and
 * `chain_read_v1.account_pnl_rank_wallets`) can serve a surface right now. Each surface reads it only
 * behind its own switch (`BLAST_HOME_TRADERS_INFRA_RANK`, `BLAST_SMART_MONEY_INFRA_RANK`); with the
 * switch off nothing here runs. With it on, a surface whose views are missing, unreadable or empty
 * keeps the web's own ranking, so a deploy before infra's writer, or an infra rollback, degrades to
 * today's answer instead of an error.
 *
 * The answer is kept for `ACCOUNT_PNL_RANK_PROBE_MS` per process and is never sticky: an infra
 * rollback can drop the views again. Stale figures are still served (infra keeps each entity's last
 * known figure); a writer more than `ACCOUNT_PNL_RANK_STALE_MS` behind raises the stale alert.
 */

export const ACCOUNT_PNL_RANK_PROBE_MS = 30_000;
/** `max(as_of_ms)` this far behind the clock raises `social.account_pnl_rank` `outcome=stale` (infra refreshes every 30 s). */
export const ACCOUNT_PNL_RANK_STALE_MS = 5 * 60_000;

export type AccountPnlRankSurface = "board" | "smart_money";
/** Why a surface is not on blast-infra's ranking. */
export type AccountPnlRankFallback = "view_missing" | "no_privilege" | "empty" | "read_failed";

/** Names no relation, so it parses while the views are absent. */
const PROBE_SQL = `SELECT
    to_regclass('chain_read_v1.account_pnl_rank') IS NOT NULL AS rank_exists,
    coalesce(has_table_privilege(to_regclass('chain_read_v1.account_pnl_rank'), 'SELECT'), false) AS rank_readable,
    to_regclass('chain_read_v1.account_pnl_rank_wallets') IS NOT NULL AS wallets_exists,
    coalesce(has_table_privilege(to_regclass('chain_read_v1.account_pnl_rank_wallets'), 'SELECT'), false) AS wallets_readable`;

/** Run only once the ranking view is readable. */
const FILLED_SQL = `SELECT count(*) FILTER (WHERE r.listed AND r.entity_kind = 'account')::int AS listed, max(r.as_of_ms)::text AS as_of_ms
  FROM chain_read_v1.account_pnl_rank r`;

type ProbeRow = Readonly<{ rank_exists: boolean; rank_readable: boolean; wallets_exists: boolean; wallets_readable: boolean }>;

/** One probe's answer: per surface, null when available or the reason it is not. */
export type AccountPnlRankProbe = Readonly<{
  board: AccountPnlRankFallback | null;
  smartMoney: AccountPnlRankFallback | null;
  /** The ranking's latest market cut (chain time), when it was readable. */
  asOfMs: number | null;
  checkedMs: number;
}>;

type ProbeState = {
  probe: AccountPnlRankProbe | undefined;
  inFlight: Promise<AccountPnlRankProbe> | undefined;
  /** The probe each surface last reported, so each reports once per probe, not per request. */
  reported: Map<AccountPnlRankSurface, AccountPnlRankProbe>;
};

function state(): ProbeState {
  return processSingleton("social.home.account-pnl-rank", (): ProbeState => ({ probe: undefined, inFlight: undefined, reported: new Map() }));
}

function viewFallback(exists: boolean, readable: boolean): AccountPnlRankFallback | null {
  if (!exists) return "view_missing";
  return readable ? null : "no_privilege";
}

async function probe(db: ReadableDatabase, nowMs: number): Promise<AccountPnlRankProbe> {
  const views = (await db.read<ProbeRow>(PROBE_SQL)).rows[0]!;
  const rank = viewFallback(views.rank_exists, views.rank_readable);
  const wallets = viewFallback(views.wallets_exists, views.wallets_readable);
  if (rank) return { board: rank, smartMoney: rank, asOfMs: null, checkedMs: nowMs };
  const filled = (await db.read<{ listed: number; as_of_ms: string | null }>(FILLED_SQL)).rows[0]!;
  return {
    board: filled.listed > 0 ? null : "empty",
    smartMoney: wallets,
    asOfMs: filled.as_of_ms === null ? null : Number(filled.as_of_ms),
    checkedMs: nowMs,
  };
}

/**
 * The surface's availability (`null` when it reads blast-infra's ranking), from this process's last
 * probe when it is under `ACCOUNT_PNL_RANK_PROBE_MS` old. Concurrent callers share one probe. A probe
 * that fails for another reason (a timeout) throws to the caller, as any read would.
 */
export async function accountPnlRankAvailable(db: ReadableDatabase, surface: AccountPnlRankSurface, nowMs: number): Promise<AccountPnlRankFallback | null> {
  const current = state();
  let answer = current.probe;
  if (!answer || nowMs - answer.checkedMs >= ACCOUNT_PNL_RANK_PROBE_MS) {
    current.inFlight ??= probe(db, nowMs).finally(() => { current.inFlight = undefined; });
    answer = await current.inFlight;
    current.probe = answer;
  }
  report(surface, answer, nowMs);
  return surface === "board" ? answer.board : answer.smartMoney;
}

/**
 * A read of the views failed as unavailable (`isAccountPnlRankUnavailable`): the surfaces stay off
 * blast-infra's ranking until the next probe is due, so a renamed column costs one failed read per
 * probe period, not one per request.
 */
export function accountPnlRankReadFailed(surface: AccountPnlRankSurface, error: unknown, nowMs: number): void {
  const reason = unavailableReason(error) ?? "read_failed";
  const current = state();
  current.probe = { board: reason, smartMoney: reason, asOfMs: null, checkedMs: nowMs };
  report(surface, current.probe, nowMs);
}

/** SQLSTATEs that mean the views are not (or no longer) what this code reads: serve the old path. */
const UNAVAILABLE: Readonly<Record<string, AccountPnlRankFallback>> = {
  "42P01": "view_missing", // undefined table
  "3F000": "view_missing", // undefined schema
  "42501": "no_privilege", // insufficient privilege
  "42703": "read_failed", // undefined column: the draft contract's columns moved
};

function unavailableReason(error: unknown): AccountPnlRankFallback | undefined {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? UNAVAILABLE[code] : undefined;
}

export function isAccountPnlRankUnavailable(error: unknown): boolean {
  return unavailableReason(error) !== undefined;
}

/**
 * `social.account_pnl_rank`, once per surface per probe: `outcome=infra` with the ranking's age, or
 * `outcome=fallback` with the reason. A ranking more than `ACCOUNT_PNL_RANK_STALE_MS` behind (still
 * served) also logs `outcome=stale` and a warn line, the alert to watch.
 */
function report(surface: AccountPnlRankSurface, answer: AccountPnlRankProbe, nowMs: number): void {
  const current = state();
  if (current.reported.get(surface) === answer) return;
  current.reported.set(surface, answer);
  const reason = surface === "board" ? answer.board : answer.smartMoney;
  const age_ms = answer.asOfMs === null ? undefined : Math.max(0, nowMs - answer.asOfMs);
  if (reason) {
    observeMetric("social.account_pnl_rank", { surface, outcome: "fallback", reason, age_ms });
    return;
  }
  observeMetric("social.account_pnl_rank", { surface, outcome: "infra", age_ms });
  if (age_ms !== undefined && age_ms > ACCOUNT_PNL_RANK_STALE_MS) reportStale(surface, age_ms);
}

function reportStale(surface: AccountPnlRankSurface, age_ms: number): void {
  observeMetric("social.account_pnl_rank", { surface, outcome: "stale", age_ms, stale_after_ms: ACCOUNT_PNL_RANK_STALE_MS });
  try {
    console.warn(JSON.stringify({
      level: "warn",
      metric: "social.account_pnl_rank",
      message: "blast-infra's PnL ranking is behind; its last figures are still served.",
      surface,
      outcome: "stale",
      age_ms,
    }));
  } catch { /* A log sink failure must not affect the read. */ }
}

/** Tests: forget the probe and what each surface reported (each test database starts without the views). */
export function resetAccountPnlRankProbe(): void {
  const current = state();
  current.probe = undefined;
  current.inFlight = undefined;
  current.reported.clear();
}
