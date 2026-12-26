import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { databaseErrorCause } from "@blast/core/modules/database/retry.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readInfraCoverage, toleratedMissing, type InfraCoverage } from "@blast/server/modules/social/home/trader-pnl.ts";

/**
 * Whether blast-infra's all-time PnL ranking (Release C, `chain_read_v1.account_pnl_rank`) can serve the
 * Home board right now. The board reads it only behind its switch (`BLAST_HOME_TRADERS_INFRA_RANK`); with
 * the switch off nothing here runs. With it on, while the view is missing, unreadable or empty the board
 * keeps the web's own ranking, so a deploy before infra's writer, or an infra rollback, degrades to
 * today's answer instead of an error. The board also leaves a ranking that misses accounts the stored
 * one ranks, because nobody may be dropped from it.
 *
 * The probe's answer is kept for `ACCOUNT_PNL_RANK_PROBE_MS` per process and never sticky: an infra
 * rollback can drop the view again. Only a process's first probe is waited for; later ones run behind
 * the last answer. Stale figures are still served (infra keeps each entity's last known figure); a
 * writer more than `ACCOUNT_PNL_RANK_STALE_MS` behind raises the stale alert.
 */

export const ACCOUNT_PNL_RANK_PROBE_MS = 30_000;
/** `max(as_of_ms)` this far behind the clock raises `social.account_pnl_rank` `outcome=stale` (infra refreshes every 30 s). */
export const ACCOUNT_PNL_RANK_STALE_MS = 5 * 60_000;
/** How long the board tolerates one account infra has not ranked: its refresh lag for a new account. */
export const ACCOUNT_PNL_RANK_PARTIAL_MS = 2 * 60_000;

/** Why the board is not on blast-infra's ranking. `partial`: it misses accounts the stored ranking has. */
export type AccountPnlRankFallback = "view_missing" | "no_privilege" | "empty" | "partial" | "read_failed";

/** Names no relation, so it parses while the view is absent. */
const VIEW_SQL = `SELECT to_regclass('chain_read_v1.account_pnl_rank') IS NOT NULL AS present,
    coalesce(has_table_privilege(to_regclass('chain_read_v1.account_pnl_rank'), 'SELECT'), false) AS readable`;

type ViewRow = Readonly<{ present: boolean; readable: boolean }>;

/** The probe's answer, until the next one. */
type Probe = Readonly<{
  /** Null when the board reads blast-infra's ranking. */
  fallback: AccountPnlRankFallback | null;
  /** The failure behind `read_failed`, as a label (SQLSTATE or error name, never its text). */
  cause?: string;
  /** The ranking's latest market cut (chain time), when it was read. */
  asOfMs: number | null;
  /** Accounts the stored ranking has and blast-infra's does not. */
  missing?: number;
  /** The missing accounts this probe leaves behind for the next one. Ids, so never reported. */
  absence?: Absence;
  checkedMs: number;
}>;

/** Accounts missing from blast-infra's ranking: since when each has been, and whether the board left infra for them. */
type Absence = Readonly<{ sinceMs: ReadonlyMap<string, number>; left: boolean }>;
const NONE_ABSENT: Absence = { sinceMs: new Map(), left: false };

type Refresh = Readonly<{ startedMs: number; done: Promise<Probe> }>;

type ProbeState = {
  probe: Probe | undefined;
  /** The probe in flight. Its answer is kept only while it is still this one: a failed read drops it. */
  refresh: Refresh | undefined;
  absence: Absence;
};

function state(): ProbeState {
  return processSingleton("social.home.account-pnl-rank", (): ProbeState => ({ probe: undefined, refresh: undefined, absence: NONE_ABSENT }));
}

const milliseconds = (value: string | null): number | null => (value === null ? null : Number(value));

/**
 * Whether the accounts missing from blast-infra's ranking take the board off it. More than the stored
 * ranking's own tolerance do at once. A few may only be new accounts infra has not refreshed yet, so
 * they do once any one of them has been missing for `ACCOUNT_PNL_RANK_PARTIAL_MS`. Then the board stays
 * off until a probe finds none missing, so it does not flip between the two rankings.
 */
function absenceAfter({ missing, missing_ids, stored }: InfraCoverage, nowMs: number): Absence {
  if (missing === 0) return NONE_ABSENT;
  const held = state().absence;
  const sinceMs = new Map(missing_ids.map((id) => [id, held.sinceMs.get(id) ?? nowMs]));
  const overdue = [...sinceMs.values()].some((since) => nowMs - since >= ACCOUNT_PNL_RANK_PARTIAL_MS);
  return { sinceMs, left: held.left || overdue || missing > toleratedMissing(stored) };
}

async function readProbe(primary: ReadableDatabase, nowMs: number): Promise<Probe> {
  const { present, readable } = (await primary.read<ViewRow>(VIEW_SQL)).rows[0]!;
  if (!present || !readable) return { fallback: present ? "no_privilege" : "view_missing", asOfMs: null, checkedMs: nowMs };
  const coverage = await readInfraCoverage(primary);
  const answer = { asOfMs: milliseconds(coverage.as_of_ms), missing: coverage.missing, checkedMs: nowMs };
  // No row, or none with a figure from either side: there is no board to show from it.
  if (coverage.shown === 0) return { ...answer, fallback: "empty" };
  const absence = absenceAfter(coverage, nowMs);
  return { ...answer, absence, fallback: absence.left ? "partial" : null };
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

function settle(probe: Probe, nowMs: number): void {
  const held = state();
  held.refresh = undefined;
  held.probe = probe;
  if (probe.absence) held.absence = probe.absence;
  report(probe, nowMs);
}

function startRefresh(primary: ReadableDatabase, nowMs: number): Refresh {
  const held = state();
  const mine: Refresh = {
    startedMs: nowMs,
    done: readProbe(primary, nowMs).catch((error: unknown) => failed(error, nowMs)).then((answer) => {
      if (held.refresh === mine) settle(answer, nowMs);
      return held.probe ?? answer;
    }),
  };
  return mine;
}

/**
 * The board's answer. A process's first caller waits for a probe, shared by concurrent ones. From then
 * on the last answer serves, and once it is `ACCOUNT_PNL_RANK_PROBE_MS` old a probe replaces it without
 * holding up a request. A probe that fails keeps the board off infra for one probe period, and so does
 * one still unanswered a period after it started, so under steady traffic no answer is served for more
 * than two periods. A read that fails while a probe is in flight outlives that probe's answer.
 */
async function currentProbe(primary: ReadableDatabase, nowMs: number): Promise<Probe> {
  const held = state();
  if (held.refresh && nowMs - held.refresh.startedMs >= ACCOUNT_PNL_RANK_PROBE_MS) {
    settle({ fallback: "read_failed", cause: "ProbeTimeout", asOfMs: null, checkedMs: nowMs }, nowMs);
  }
  if (!held.probe || nowMs - held.probe.checkedMs >= ACCOUNT_PNL_RANK_PROBE_MS) {
    held.refresh ??= startRefresh(primary, nowMs);
  }
  return held.probe ?? held.refresh!.done;
}

/** Why the Home PnL board (and Home's pro traders) is not on blast-infra's ranking; null when it is. */
export async function boardInfraFallback(primary: ReadableDatabase, nowMs: number): Promise<AccountPnlRankFallback | null> {
  return (await currentProbe(primary, nowMs)).fallback;
}

/**
 * A read of the ranking failed (`isAccountPnlRankFailure`): the board stays off it until the next probe,
 * so a broken view costs one failed read per probe period, not one per request.
 */
export function accountPnlRankReadFailed(error: unknown, nowMs: number): void {
  settle(failed(error, nowMs), nowMs);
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
 * `social.account_pnl_rank`, once per probe or failed read: `outcome=infra` with the ranking's age, or
 * `outcome=fallback` with the reason, and how many accounts are `missing`. A ranking more than
 * `ACCOUNT_PNL_RANK_STALE_MS` behind (still served) also logs `outcome=stale` and a warn line, the
 * alert to watch.
 */
function report(answer: Probe, nowMs: number): void {
  const age_ms = answer.asOfMs === null ? undefined : Math.max(0, nowMs - answer.asOfMs);
  const { missing, cause } = answer;
  if (answer.fallback) {
    observeMetric("social.account_pnl_rank", { surface: "board", outcome: "fallback", reason: answer.fallback, cause, missing, age_ms });
    return;
  }
  observeMetric("social.account_pnl_rank", { surface: "board", outcome: "infra", missing, age_ms });
  if (age_ms !== undefined && age_ms > ACCOUNT_PNL_RANK_STALE_MS) reportStale(age_ms);
}

function reportStale(age_ms: number): void {
  observeMetric("social.account_pnl_rank", { surface: "board", outcome: "stale", age_ms, stale_after_ms: ACCOUNT_PNL_RANK_STALE_MS });
  try {
    console.warn(JSON.stringify({
      level: "warn",
      metric: "social.account_pnl_rank",
      message: "blast-infra's PnL ranking is behind; its last figures are still served.",
      surface: "board",
      outcome: "stale",
      age_ms,
    }));
  } catch { /* A log sink failure must not affect the read. */ }
}

/** Tests: forget the probe (each test database starts without the view). */
export function resetAccountPnlRankProbe(): void {
  Object.assign(state(), { probe: undefined, refresh: undefined, absence: NONE_ABSENT });
}
