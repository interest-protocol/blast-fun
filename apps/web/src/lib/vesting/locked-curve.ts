import { isContinuousSchedule, releaseAfter } from "./detail-schedule.ts";
import { directoryAmounts, type DirectoryRow } from "./directory.ts";
import { scheduleBounds, singleLinearRelease } from "./schedule-display.ts";

/** What of one coin is still locked at a moment, in whole coins. */
export type LockedPoint = Readonly<{ at: number; locked: number }>;
export type LockedCurve = Readonly<{ from: number; to: number; points: readonly LockedPoint[] }>;
export type Release = Readonly<{ from: number; to: number; amount: number }>;

const DAY = 86_400_000;
export const YEAR = 365 * DAY;
/** More moments than a phone's or a desktop's plot has room to tell apart: past them the curve is read at even steps. */
const MOST_STEPS = 600;
const EVEN_STEPS = 400;

/** The schedules that still lock something, or null when one of them can't be read: its share of a total is not known. */
export function lockingRows(rows: readonly DirectoryRow[], now: bigint): readonly DirectoryRow[] | null {
  const active = rows.filter(row => row.status === "active");
  if (active.some(row => row.coin_decimals === null || !directoryAmounts(row, now))) return null;
  return active.filter(row => directoryAmounts(row, now)!.unvested > 0n);
}

const whole = (atoms: bigint, { coin_decimals }: DirectoryRow) => Number(atoms) / 10 ** (coin_decimals ?? 0);
const coinsOf = (rows: readonly DirectoryRow[], atoms: bigint) => rows[0] ? whole(atoms, rows[0]) : 0;

/** What `rows` still lock at a moment. Nothing more is locked later than now, so an earlier moment is not asked for. */
export const lockedAt = (rows: readonly DirectoryRow[], at: number) =>
  rows.reduce((sum, row) => sum + whole(directoryAmounts(row, BigInt(Math.floor(at)))?.unvested ?? 0n, row), 0);

/** What comes free between two moments, exact until it is a number of coins. The rows are of one coin. */
export const freed = (rows: readonly DirectoryRow[], from: number, to: number) => coinsOf(rows, rows.reduce((sum, row) => {
  const [before, after] = [from, to].map(at => directoryAmounts(row, BigInt(Math.floor(at)))?.unvested ?? 0n);
  return sum + before! - after!;
}, 0n));

/** The moments one schedule's line turns at, as many as `most`; null when it has more. */
function turns(row: DirectoryRow, most: number): readonly number[] | null {
  const { terms } = row;
  if (terms.kind === "checkpoints") return terms.checkpoints && terms.checkpoints.length <= most ? terms.checkpoints.map(point => Number(point.timestamp_ms)) : null;
  const start = Number(terms.start_ms), cliff = start + Number(terms.cliff_ms), end = start + Number(terms.period_ms) * Number(terms.periods);
  if (singleLinearRelease(terms, row.total)) return [end];
  if (isContinuousSchedule(row)) return [start, cliff, end];
  const steps = Number(terms.periods);
  if (steps > most) return null;
  return Array.from({ length: steps }, (_, i) => start + (i + 1) * Number(terms.period_ms)).filter(at => at > cliff).concat(cliff);
}

/** What stays locked from now to the last release: flat between releases, straight where coins stream out. */
export function lockedCurve(rows: readonly DirectoryRow[], nowMs: number): LockedCurve | null {
  const to = Math.max(0, ...rows.map(row => Number(scheduleBounds(row.terms)?.[1] ?? 0)));
  if (!rows.length || to <= nowMs) return null;
  const at = new Set([nowMs, to]);
  let even = false;
  for (const row of rows) {
    const moments = turns(row, MOST_STEPS);
    // Just before each release too: that is where the line is still at its old height.
    for (const moment of moments ?? []) if (moment > nowMs) at.add(Math.max(nowMs, moment - 1)).add(moment);
    even ||= moments === null || at.size > MOST_STEPS * 2;
    if (even) break;
  }
  const moments = even ? Array.from({ length: EVEN_STEPS + 1 }, (_, i) => nowMs + (to - nowMs) * i / EVEN_STEPS) : [...at].sort((a, b) => a - b);
  return { from: nowMs, to, points: moments.map(moment => ({ at: moment, locked: lockedAt(rows, moment) })) };
}

export type SpanUnit = "month" | "day";
/** The spans a curve is read in: a month of a long one, a day of a short one. */
export const spanUnit = ({ from, to }: Pick<LockedCurve, "from" | "to">): SpanUnit => to - from > 100 * DAY ? "month" : "day";

/** The calendar month or day (UTC) a moment is in. */
export function spanAt(at: number, unit: SpanUnit): Readonly<{ from: number; to: number }> {
  const date = new Date(at), year = date.getUTCFullYear(), month = date.getUTCMonth();
  return unit === "month" ? { from: Date.UTC(year, month), to: Date.UTC(year, month + 1) } : { from: Date.UTC(year, month, date.getUTCDate()), to: Date.UTC(year, month, date.getUTCDate() + 1) };
}

/** What comes free in the month or the day of a moment, from now on. */
export function releasedIn(rows: readonly DirectoryRow[], at: number, unit: SpanUnit, nowMs: number): Release {
  const { from, to } = spanAt(at, unit);
  return { from, to, amount: Math.max(0, freed(rows, Math.max(nowMs, from - 1), Math.max(nowMs, to - 1))) };
}

const streams = (row: DirectoryRow, now: bigint) => isContinuousSchedule(row) && directoryAmounts(row, now)!.vested > 0n;

/** A release this close is told by how long until it, one further off by its day. */
export const isSoon = (at: number, nowMs: number) => at - nowMs < DAY;

/** `at`: null once coins stream out already. `daily`: the amount is a day's, not one moment's. */
export type NextRelease = Readonly<{ amount: number; at: number | null; daily: boolean }>;

/**
 * The next release: all that comes free at that one moment, and nothing later. A stream has no such moment: it is told by
 * what comes free in a day, from now or from when it starts. Its first moment alone would read as nothing. One that waits
 * first does have it: all that built up comes free at once.
 */
export function nextRelease(rows: readonly DirectoryRow[], nowMs: number): NextRelease | null {
  const now = BigInt(nowMs), dated = rows.filter(row => !streams(row, now));
  const releases = dated.flatMap(row => { const next = releaseAfter(row, now); return next ? [{ row, next }] : []; });
  if (releases.length) {
    const at = releases.reduce((first, { next }) => next.time < first ? next.time : first, releases[0]!.next.time);
    const then = releases.filter(({ next }) => next.time === at), starting = then.map(({ row }) => row);
    const amount = coinsOf(rows, then.reduce((sum, { next }) => sum + next.amount, 0n));
    const firstDay = starting.every(row => isContinuousSchedule(row) && row.terms.kind === "linear" && row.terms.cliff_ms === "0") ? freed(starting, Number(at) - 1, Number(at) - 1 + DAY) : 0;
    return firstDay > amount ? { amount: firstDay, at: Number(at), daily: true } : { amount, at: Number(at), daily: false };
  }
  return dated.length < rows.length ? { amount: freed(rows, nowMs, nowMs + DAY), at: null, daily: true } : null;
}

/** Round heights for the value axis, 0 first, at most three: `100K, 50K, 0`. */
export function valueTicks(most: number): readonly number[] {
  if (!(most > 0)) return [0];
  const size = 10 ** Math.floor(Math.log10(most / 2));
  const step = [5, 2.5, 2, 1].map(n => n * size).find(n => n <= most / 2) ?? size;
  return [0, step, step * 2];
}

/** The months or days named under the curve, never so many that they touch. */
export function dateTicks({ from, to }: Pick<LockedCurve, "from" | "to">, most: number): readonly number[] {
  const unit = spanUnit({ from, to }), start = new Date(from);
  const at = (n: number) => unit === "month" ? Date.UTC(start.getUTCFullYear(), n) : Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + n);
  const first = unit === "month" ? start.getUTCMonth() + 1 : 1;
  const count = Math.ceil((to - from) / (unit === "month" ? 30.4 * DAY : DAY));
  const step = [1, 2, 3, 6, 12, 24, 36, 60, 120].find(n => count / n <= most) ?? count;
  // Years start on a January, half years on a January or a July.
  const aligned = unit === "month" ? Math.ceil(first / step) * step : first;
  const ticks: number[] = [];
  for (let n = aligned; ticks.length < most && at(n) < to - (to - from) * 0.06; n += step) ticks.push(at(n));
  return ticks;
}
