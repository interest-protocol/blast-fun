import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { databaseErrorCause } from "@blast/core/modules/database/retry.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readInfraCoverage, toleratedMissing, type InfraCoverage } from "@blast/server/modules/social/home/trader-pnl.ts";

/**
 * Whether blast-infra's all-time PnL ranking (Release C: `chain_read_v1.account_pnl_rank` and
 * `chain_read_v1.account_pnl_rank_wallets`) can serve a surface right now. Each surface reads it only
 * behind its own switch (`BLAST_HOME_TRADERS_INFRA_RANK`, `BLAST_SMART_MONEY_INFRA_RANK`); with the
 * switch off nothing here runs. With it on, a surface whose views are missing, unreadable or empty
 * keeps the web's own ranking, so a deploy before infra's writer, or an infra rollback, degrades to
 * today's answer instead of an error. The board also leaves a ranking that misses accounts the stored
 * one ranks, because nobody may be dropped from it.
 *
 * Each surface has its own probe, kept for `ACCOUNT_PNL_RANK_PROBE_MS` per process and never sticky:
 * an infra rollback can drop the views again. Stale figures are still served (infra keeps each entity's
 * last known figure); a writer more than `ACCOUNT_PNL_RANK_STALE_MS` behind raises the stale alert.
 */

export const ACCOUNT_PNL_RANK_PROBE_MS = 30_000;
/** `max(as_of_ms)` this far behind the clock raises `social.account_pnl_rank` `outcome=stale` (infra refreshes every 30 s). */
export const ACCOUNT_PNL_RANK_STALE_MS = 5 * 60_000;
/** How long the board tolerates a few accounts infra has not ranked: its refresh lag for a new account. */
export const ACCOUNT_PNL_RANK_PARTIAL_MS = 2 * 60_000;

export type AccountPnlRankSurface = "board" | "smart_money";

/**
 * blast-infra's own Smart Money label (the single source of truth for labels): the tag on both views,
 * and the rule it applied on the ranking view, the same on every row. Their names live only here.
 */
export const SMART_MONEY_COLUMNS = {
  /** `boolean` on `account_pnl_rank` and `account_pnl_rank_wallets`. */
  tag: "smart_money",
  /** `text` on `account_pnl_rank`: `realized`. */
  basis: "smart_money_basis",
  /** `bigint` on `account_pnl_rank`: the rank cutoff. */
  cutoff: "smart_money_cutoff",
} as const;

/** Why a surface is not on blast-infra's ranking. `partial`: it misses accounts the stored ranking has (board only). */
export type AccountPnlRankFallback = "view_missing" | "no_privilege" | "empty" | "partial" | "read_failed";
/** Why Smart Money applies our copy of blast-infra's rule instead of its label. */
export type SmartMoneyLabelFallback = "rule_columns_missing" | "rule_stamp_unusable" | "label_read_failed";

/** Names no relation, so it parses while the views are absent. */
const PROBE_SQL = `SELECT
    to_regclass('chain_read_v1.account_pnl_rank') IS NOT NULL AS rank_exists,
    coalesce(has_table_privilege(to_regclass('chain_read_v1.account_pnl_rank'), 'SELECT'), false) AS rank_readable,
    to_regclass('chain_read_v1.account_pnl_rank_wallets') IS NOT NULL AS wallets_exists,
    coalesce(has_table_privilege(to_regclass('chain_read_v1.account_pnl_rank_wallets'), 'SELECT'), false) AS wallets_readable,
    (SELECT count(*) FROM pg_catalog.pg_attribute
      WHERE NOT attisdropped AND attnum > 0 AND (
        (attrelid = to_regclass('chain_read_v1.account_pnl_rank')
          AND attname IN ('${SMART_MONEY_COLUMNS.tag}', '${SMART_MONEY_COLUMNS.basis}', '${SMART_MONEY_COLUMNS.cutoff}'))
        OR (attrelid = to_regclass('chain_read_v1.account_pnl_rank_wallets') AND attname = '${SMART_MONEY_COLUMNS.tag}')))::int = 4 AS label_columns`;

/** Run only once both views are readable: the ranking's age, and whether each view has a row. */
const SMART_FILLED_SQL = `SELECT max(r.as_of_ms)::text AS as_of_ms,
    count(*) > 0 AND EXISTS (SELECT 1 FROM chain_read_v1.account_pnl_rank_wallets) AS filled
  FROM chain_read_v1.account_pnl_rank r`;
assertChainReadThroughViews(SMART_FILLED_SQL);

type ProbeRow = Readonly<{ rank_exists: boolean; rank_readable: boolean; wallets_exists: boolean; wallets_readable: boolean; label_columns: boolean }>;

/** One surface's answer, until the next probe. */
type Probe = Readonly<{
  /** Null when the surface reads blast-infra's ranking. */
  fallback: AccountPnlRankFallback | null;
  /** The failure behind `read_failed`, as a label (SQLSTATE or error name, never its text). */
  cause?: string;
  /** The ranking's latest market cut (chain time), when it was read. */
  asOfMs: number | null;
  /** Board: accounts the stored ranking has and blast-infra's does not. */
  missing?: number;
  /** Smart Money: why our copy of the rule applies; absent when blast-infra's label does. */
  label?: SmartMoneyLabelFallback;
  checkedMs: number;
}>;

type SurfaceState = {
  probe: Probe | undefined;
  inFlight: Promise<void> | undefined;
  /** The probe last reported, so a surface reports once per probe, not per request. */
  reported: Probe | undefined;
  /** Bumped by every failed read, so a probe started before it cannot overwrite it. */
  latches: number;
};

type ProbeState = {
  surfaces: Readonly<Record<AccountPnlRankSurface, SurfaceState>>;
  /** Since when every board probe has found accounts missing, and whether the board left infra for it. */
  partial: Readonly<{ sinceMs: number; left: boolean }> | undefined;
};

function state(): ProbeState {
  const surface = (): SurfaceState => ({ probe: undefined, inFlight: undefined, reported: undefined, latches: 0 });
  return processSingleton("social.home.account-pnl-rank", (): ProbeState => ({ surfaces: { board: surface(), smart_money: surface() }, partial: undefined }));
}

function viewFallback(exists: boolean, readable: boolean): AccountPnlRankFallback | null {
  if (!exists) return "view_missing";
  return readable ? null : "no_privilege";
}

const milliseconds = (value: string | null): number | null => (value === null ? null : Number(value));

/**
 * Whether the accounts missing from blast-infra's ranking take the board off it. More than the stored
 * ranking's own tolerance do at once. A few may only be new accounts infra has not refreshed yet, so
 * they do after `ACCOUNT_PNL_RANK_PARTIAL_MS` of probes that each found some. Then the board stays off
 * until a probe finds none missing, so it does not flip between the two rankings.
 */
function leavesForMissing({ missing, stored }: InfraCoverage, nowMs: number): boolean {
  const held = state();
  if (missing === 0) {
    held.partial = undefined;
    return false;
  }
  const sinceMs = held.partial?.sinceMs ?? nowMs;
  const left = held.partial?.left === true || missing > toleratedMissing(stored) || nowMs - sinceMs >= ACCOUNT_PNL_RANK_PARTIAL_MS;
  held.partial = { sinceMs, left };
  return left;
}

async function readBoardProbe(primary: ReadableDatabase, nowMs: number): Promise<Probe> {
  const views = (await primary.read<ProbeRow>(PROBE_SQL)).rows[0]!;
  const fallback = viewFallback(views.rank_exists, views.rank_readable);
  if (fallback) return { fallback, asOfMs: null, checkedMs: nowMs };
  const coverage = await readInfraCoverage(primary);
  const answer = { asOfMs: milliseconds(coverage.as_of_ms), missing: coverage.missing, checkedMs: nowMs };
  // No row, or none with a figure from either side: there is no board to show from it.
  if (coverage.shown === 0) return { ...answer, fallback: "empty" };
  return { ...answer, fallback: leavesForMissing(coverage, nowMs) ? "partial" : null };
}

type SmartReader = Readonly<{ fallback: AccountPnlRankFallback | null; asOfMs: number | null; labelColumns: boolean }>;

async function readSmartReader(db: ReadableDatabase): Promise<SmartReader> {
  const views = (await db.read<ProbeRow>(PROBE_SQL)).rows[0]!;
  const fallback = viewFallback(views.rank_exists, views.rank_readable) ?? viewFallback(views.wallets_exists, views.wallets_readable);
  if (fallback) return { fallback, asOfMs: null, labelColumns: false };
  const filled = (await db.read<{ as_of_ms: string | null; filled: boolean }>(SMART_FILLED_SQL)).rows[0]!;
  return { fallback: filled.filled ? null : "empty", asOfMs: milliseconds(filled.as_of_ms), labelColumns: views.label_columns };
}

/** Smart Money reads on both roles (levels and the stamp on the primary, the rest on the replica), so both must be able to. */
async function readSmartProbe(primary: ReadableDatabase, replica: ReadableDatabase, nowMs: number): Promise<Probe> {
  const readers = await Promise.all([...new Set([primary, replica])].map(readSmartReader));
  const label = readers.every((reader) => reader.labelColumns) ? {} : { label: "rule_columns_missing" as const };
  return { fallback: readers.find((reader) => reader.fallback)?.fallback ?? null, asOfMs: readers[0]!.asOfMs, ...label, checkedMs: nowMs };
}

/** A failed read (a view gone mid-probe, a timeout, a figure this code cannot parse), as an answer for one probe period. */
function failed(error: unknown, nowMs: number): Probe {
  const cause = databaseErrorCause(error);
  const code = cause && typeof cause === "object" ? (cause as { code?: unknown }).code : undefined;
  return { fallback: (typeof code === "string" && UNAVAILABLE[code]) || "read_failed", cause: errorLabel(cause), asOfMs: null, checkedMs: nowMs };
}

/** The SQLSTATEs with a reason of their own; every other failure is `read_failed`. */
const UNAVAILABLE: Readonly<Record<string, AccountPnlRankFallback>> = {
  "42P01": "view_missing", // undefined table
  "3F000": "view_missing", // undefined schema
  "42501": "no_privilege", // insufficient privilege
};

/**
 * The surface's answer, from this process's last probe when it is under `ACCOUNT_PNL_RANK_PROBE_MS` old.
 * Concurrent callers share one probe. A probe that fails keeps the surface off infra for one probe
 * period; a read that failed while a probe was in flight outlives that probe's answer.
 */
async function currentProbe(surface: AccountPnlRankSurface, nowMs: number, read: () => Promise<Probe>): Promise<Probe> {
  const held = state().surfaces[surface];
  if (!held.probe || nowMs - held.probe.checkedMs >= ACCOUNT_PNL_RANK_PROBE_MS) {
    const latches = held.latches;
    held.inFlight ??= read().catch((error: unknown) => failed(error, nowMs)).then((answer) => {
      held.inFlight = undefined;
      if (held.latches === latches || !held.probe) held.probe = answer;
    });
    await held.inFlight;
  }
  const answer = held.probe!;
  report(surface, answer, nowMs);
  return answer;
}

/** Why the Home PnL board (and Home's pro traders) is not on blast-infra's ranking; null when it is. */
export async function boardInfraFallback(primary: ReadableDatabase, nowMs: number): Promise<AccountPnlRankFallback | null> {
  return (await currentProbe("board", nowMs, () => readBoardProbe(primary, nowMs))).fallback;
}

/**
 * How Smart Money reads blast-infra's ranking: `label` (its `smart_money` columns, and the rule they
 * stamp), `rank` (our copy of that rule over the ranks) while the label cannot be read, or null when the
 * worker's rule serves.
 */
export async function smartMoneyInfraRead(primary: ReadableDatabase, replica: ReadableDatabase, nowMs: number): Promise<"label" | "rank" | null> {
  const probe = await currentProbe("smart_money", nowMs, () => readSmartProbe(primary, replica, nowMs));
  if (probe.fallback) return null;
  return probe.label ? "rank" : "label";
}

function latch(surface: AccountPnlRankSurface, probe: Probe, nowMs: number): void {
  const held = state().surfaces[surface];
  held.latches += 1;
  held.probe = probe;
  report(surface, probe, nowMs);
}

/** A stamp that is not one rule this contract can carry: the label is not usable. */
export class SmartMoneyStampUnusable extends Error {
  override readonly name = "SmartMoneyStampUnusable";
}

function labelFallback(error: unknown): SmartMoneyLabelFallback {
  if (error instanceof SmartMoneyStampUnusable) return "rule_stamp_unusable";
  const cause = databaseErrorCause(error);
  return cause && typeof cause === "object" && (cause as { code?: unknown }).code === "42703" ? "rule_columns_missing" : "label_read_failed";
}

/** A read of the label failed: Smart Money applies our copy of the rule until the next probe, still on blast-infra's ranking. */
export function smartMoneyLabelFailed(error: unknown, nowMs: number): void {
  const asOfMs = state().surfaces.smart_money.probe?.asOfMs ?? null;
  latch("smart_money", { fallback: null, label: labelFallback(error), cause: errorLabel(databaseErrorCause(error)), asOfMs, checkedMs: nowMs }, nowMs);
}

/**
 * A surface's read of the ranking failed (`isAccountPnlRankFailure`): that surface stays off it until
 * the next probe, so a broken view costs one failed read per probe period, not one per request. The
 * other surface keeps its answer.
 */
export function accountPnlRankReadFailed(surface: AccountPnlRankSurface, error: unknown, nowMs: number): void {
  latch(surface, failed(error, nowMs), nowMs);
}

/**
 * Whether an error from a read on blast-infra's ranking takes the web's own ranking instead: any but a
 * published refusal, which the fallback would only repeat. Not a list of codes: a type or function
 * mismatch, a timeout or a null figure would otherwise fail every request while the switch is on.
 */
export function isAccountPnlRankFailure(error: unknown): boolean {
  return !(error instanceof SocialRouteError);
}

/**
 * `social.account_pnl_rank`, once per surface per probe: `outcome=infra` with the ranking's age, or
 * `outcome=fallback` with the reason; the board adds how many accounts are `missing`. A ranking more
 * than `ACCOUNT_PNL_RANK_STALE_MS` behind (still served) also logs `outcome=stale` and a warn line, the
 * alert to watch.
 */
function report(surface: AccountPnlRankSurface, answer: Probe, nowMs: number): void {
  const held = state().surfaces[surface];
  if (held.reported === answer) return;
  held.reported = answer;
  const age_ms = answer.asOfMs === null ? undefined : Math.max(0, nowMs - answer.asOfMs);
  const { missing, cause } = answer;
  if (answer.fallback) {
    observeMetric("social.account_pnl_rank", { surface, outcome: "fallback", reason: answer.fallback, cause, missing, age_ms });
    return;
  }
  observeMetric("social.account_pnl_rank", { surface, outcome: "infra", reason: answer.label, cause, missing, age_ms });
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

/** Tests: forget the probes (each test database starts without the views). */
export function resetAccountPnlRankProbe(): void {
  const current = state();
  for (const held of Object.values(current.surfaces)) {
    held.probe = undefined;
    held.inFlight = undefined;
    held.reported = undefined;
  }
  current.partial = undefined;
}
