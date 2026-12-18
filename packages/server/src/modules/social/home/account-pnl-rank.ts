import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { databaseErrorCause } from "@blast/core/modules/database/retry.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readInfraCoverage, toleratedMissing, type InfraCoverage } from "@blast/server/modules/social/home/trader-pnl.ts";

/**
 * Whether blast-infra's all-time PnL rankings (Release C) can serve a surface right now: the Home board from
 * `chain_read_v1.account_pnl_rank`, Smart Money from `chain_read_v1.smart_money_wallets`. Each surface reads
 * its own view, only behind its own switch (`BLAST_HOME_TRADERS_INFRA_RANK`, `BLAST_SMART_MONEY_INFRA_RANK`);
 * with the switch off nothing here runs. With it on, a surface whose view is missing, unreadable or empty
 * keeps the web's own ranking, so a deploy before infra's writer, or an infra rollback, degrades to
 * today's answer instead of an error. The board also leaves a ranking that misses accounts the stored
 * one ranks, because nobody may be dropped from it.
 *
 * Each surface has its own probe, kept for `ACCOUNT_PNL_RANK_PROBE_MS` per process and never sticky:
 * an infra rollback can drop the views again. Only a process's first probe is waited for; later ones
 * run behind the last answer. Stale figures are still served (infra keeps each entity's
 * last known figure); a writer more than `ACCOUNT_PNL_RANK_STALE_MS` behind raises the stale alert.
 */

export const ACCOUNT_PNL_RANK_PROBE_MS = 30_000;
/** `max(as_of_ms)` this far behind the clock raises `social.account_pnl_rank` `outcome=stale` (infra refreshes every 30 s). */
export const ACCOUNT_PNL_RANK_STALE_MS = 5 * 60_000;
/** How long the board tolerates one account infra has not ranked: its refresh lag for a new account. */
export const ACCOUNT_PNL_RANK_PARTIAL_MS = 2 * 60_000;

export type AccountPnlRankSurface = "board" | "smart_money";

/** Every column of `chain_read_v1.smart_money_wallets` in blast-infra's contract, one row per wallet with a realized figure. */
export const SMART_MONEY_COLUMNS = [
  "wallet", "sm_entity", "sm_entity_kind", "sm_realized_usd", "sm_realized_rank",
  "smart_money", "smart_money_basis", "smart_money_cutoff", "smart_money_scope", "links_revision", "as_of_ms",
] as const;
/** The only grouping and figure Smart Money accepts: an account's shown wallets together, any other wallet alone, by realized USD. */
const SMART_MONEY_SCOPE = "public_links";
const SMART_MONEY_BASIS = "realized";

/**
 * Why a surface is not on blast-infra's ranking. `partial` (board): it misses accounts the stored ranking has.
 * `columns_missing` and `rule_unusable` (Smart Money): its view is not the contract's, or not every row carries
 * the one rule this page can apply.
 */
export type AccountPnlRankFallback = "view_missing" | "no_privilege" | "columns_missing" | "rule_unusable" | "empty" | "partial" | "read_failed";

/** Names no relation, so it parses while the view is absent. */
const viewSql = (view: string, columns: readonly string[]): string => `SELECT
    to_regclass('${view}') IS NOT NULL AS present,
    coalesce(has_table_privilege(to_regclass('${view}'), 'SELECT'), false) AS readable,
    (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid = to_regclass('${view}') AND NOT attisdropped
      AND attname = ANY(ARRAY[${columns.map((column) => `'${column}'`).join(",")}]::name[]))::int = ${columns.length} AS complete`;
const BOARD_VIEW_SQL = viewSql("chain_read_v1.account_pnl_rank", ["entity"]);
const SMART_MONEY_VIEW_SQL = viewSql("chain_read_v1.smart_money_wallets", SMART_MONEY_COLUMNS);

type ViewRow = Readonly<{ present: boolean; readable: boolean; complete: boolean }>;

/** Run only once the view is readable: the ranking's age, and the rule its label applied, which every row must carry alike. */
const SMART_MONEY_RULE_SQL = `SELECT max(w.as_of_ms)::text AS as_of_ms, count(*)::int AS rows,
    count(*) FILTER (WHERE w.smart_money_scope = '${SMART_MONEY_SCOPE}' AND w.smart_money_basis = '${SMART_MONEY_BASIS}')::int AS ruled,
    count(w.smart_money_cutoff)::int AS cutoffs, min(w.smart_money_cutoff)::text AS cutoff, max(w.smart_money_cutoff)::text AS other_cutoff
  FROM chain_read_v1.smart_money_wallets w`;
assertChainReadThroughViews(SMART_MONEY_RULE_SQL);

type SmartMoneyRuleRow = Readonly<{ as_of_ms: string | null; rows: number; ruled: number; cutoffs: number; cutoff: string | null; other_cutoff: string | null }>;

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
  /** Smart Money: the rule blast-infra's label applied; present whenever there is no fallback. */
  rule?: SmartMoneyRule;
  /** Board: the missing accounts this probe leaves behind for the next one. Ids, so never reported. */
  absence?: Absence;
  checkedMs: number;
}>;

/** Accounts missing from blast-infra's ranking: since when each has been, and whether the board left infra for them. */
type Absence = Readonly<{ sinceMs: ReadonlyMap<string, number>; left: boolean }>;
const NONE_ABSENT: Absence = { sinceMs: new Map(), left: false };

type Refresh = Readonly<{ startedMs: number; done: Promise<Probe> }>;

type SurfaceState = {
  probe: Probe | undefined;
  /** The probe in flight. Its answer is kept only while it is still this one: a failed read drops it. */
  refresh: Refresh | undefined;
};

type ProbeState = {
  surfaces: Readonly<Record<AccountPnlRankSurface, SurfaceState>>;
  absence: Absence;
};

function state(): ProbeState {
  const surface = (): SurfaceState => ({ probe: undefined, refresh: undefined });
  return processSingleton("social.home.account-pnl-rank", (): ProbeState => ({ surfaces: { board: surface(), smart_money: surface() }, absence: NONE_ABSENT }));
}

function viewFallback({ present, readable, complete }: ViewRow): AccountPnlRankFallback | null {
  if (!present) return "view_missing";
  if (!readable) return "no_privilege";
  return complete ? null : "columns_missing";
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

async function readBoardProbe(primary: ReadableDatabase, nowMs: number): Promise<Probe> {
  const fallback = viewFallback((await primary.read<ViewRow>(BOARD_VIEW_SQL)).rows[0]!);
  if (fallback) return { fallback, asOfMs: null, checkedMs: nowMs };
  const coverage = await readInfraCoverage(primary);
  const answer = { asOfMs: milliseconds(coverage.as_of_ms), missing: coverage.missing, checkedMs: nowMs };
  // No row, or none with a figure from either side: there is no board to show from it.
  if (coverage.shown === 0) return { ...answer, fallback: "empty" };
  const absence = absenceAfter(coverage, nowMs);
  return { ...answer, absence, fallback: absence.left ? "partial" : null };
}

function ruleOf(row: SmartMoneyRuleRow): SmartMoneyRule | null {
  if (row.ruled !== row.rows) return null;
  if (row.cutoffs === 0) return { basis: SMART_MONEY_BASIS, cutoff: null };
  if (row.cutoffs !== row.rows || row.cutoff !== row.other_cutoff || !/^\d{1,15}$/.test(row.cutoff!)) return null;
  return { basis: SMART_MONEY_BASIS, cutoff: Number(row.cutoff) };
}

/** On the replica role, the only one that reads the view. */
async function readSmartMoneyProbe(replica: ReadableDatabase, nowMs: number): Promise<Probe> {
  const fallback = viewFallback((await replica.read<ViewRow>(SMART_MONEY_VIEW_SQL)).rows[0]!);
  if (fallback) return { fallback, asOfMs: null, checkedMs: nowMs };
  const row = (await replica.read<SmartMoneyRuleRow>(SMART_MONEY_RULE_SQL)).rows[0]!;
  const answer = { asOfMs: milliseconds(row.as_of_ms), checkedMs: nowMs };
  if (row.rows === 0) return { ...answer, fallback: "empty" };
  const rule = ruleOf(row);
  return rule ? { ...answer, fallback: null, rule } : { ...answer, fallback: "rule_unusable" };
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

function settle(surface: AccountPnlRankSurface, probe: Probe, nowMs: number): void {
  const held = state().surfaces[surface];
  held.refresh = undefined;
  held.probe = probe;
  if (probe.absence) state().absence = probe.absence;
  report(surface, probe, nowMs);
}

function startRefresh(surface: AccountPnlRankSurface, nowMs: number, read: () => Promise<Probe>): Refresh {
  const held = state().surfaces[surface];
  const mine: Refresh = {
    startedMs: nowMs,
    done: read().catch((error: unknown) => failed(error, nowMs)).then((answer) => {
      if (held.refresh === mine) settle(surface, answer, nowMs);
      return held.probe ?? answer;
    }),
  };
  return mine;
}

/**
 * The surface's answer. A process's first caller waits for a probe, shared by concurrent ones. From then
 * on the last answer serves, and once it is `ACCOUNT_PNL_RANK_PROBE_MS` old a probe replaces it without
 * holding up a request. A probe that fails keeps the surface off infra for one probe period, and so does
 * one still unanswered a period after it started, so under steady traffic no answer is served for more
 * than two periods. A read that fails while a probe is in flight outlives that probe's answer.
 */
async function currentProbe(surface: AccountPnlRankSurface, nowMs: number, read: () => Promise<Probe>): Promise<Probe> {
  const held = state().surfaces[surface];
  if (held.refresh && nowMs - held.refresh.startedMs >= ACCOUNT_PNL_RANK_PROBE_MS) {
    settle(surface, { fallback: "read_failed", cause: "ProbeTimeout", asOfMs: null, checkedMs: nowMs }, nowMs);
  }
  if (!held.probe || nowMs - held.probe.checkedMs >= ACCOUNT_PNL_RANK_PROBE_MS) {
    held.refresh ??= startRefresh(surface, nowMs, read);
  }
  return held.probe ?? held.refresh!.done;
}

/** Why the Home PnL board (and Home's pro traders) is not on blast-infra's ranking; null when it is. */
export async function boardInfraFallback(primary: ReadableDatabase, nowMs: number): Promise<AccountPnlRankFallback | null> {
  return (await currentProbe("board", nowMs, () => readBoardProbe(primary, nowMs))).fallback;
}

/** The rule blast-infra's Smart Money label applied, for the page to carry; null when the worker's rule serves. */
export async function smartMoneyInfraRule(replica: ReadableDatabase, nowMs: number): Promise<SmartMoneyRule | null> {
  return (await currentProbe("smart_money", nowMs, () => readSmartMoneyProbe(replica, nowMs))).rule ?? null;
}

/**
 * A surface's read of the ranking failed (`isAccountPnlRankFailure`): that surface stays off it until
 * the next probe, so a broken view costs one failed read per probe period, not one per request. The
 * other surface keeps its answer.
 */
export function accountPnlRankReadFailed(surface: AccountPnlRankSurface, error: unknown, nowMs: number): void {
  settle(surface, failed(error, nowMs), nowMs);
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
 * `social.account_pnl_rank`, once per surface per probe or failed read: `outcome=infra` with the ranking's age, or
 * `outcome=fallback` with the reason; the board adds how many accounts are `missing`. A ranking more
 * than `ACCOUNT_PNL_RANK_STALE_MS` behind (still served) also logs `outcome=stale` and a warn line, the
 * alert to watch.
 */
function report(surface: AccountPnlRankSurface, answer: Probe, nowMs: number): void {
  const age_ms = answer.asOfMs === null ? undefined : Math.max(0, nowMs - answer.asOfMs);
  const { missing, cause } = answer;
  if (answer.fallback) {
    observeMetric("social.account_pnl_rank", { surface, outcome: "fallback", reason: answer.fallback, cause, missing, age_ms });
    return;
  }
  observeMetric("social.account_pnl_rank", { surface, outcome: "infra", missing, age_ms });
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
    held.refresh = undefined;
  }
  current.absence = NONE_ABSENT;
}
