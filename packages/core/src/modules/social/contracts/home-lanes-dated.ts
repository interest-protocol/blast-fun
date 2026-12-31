import { z } from "zod";

import { frameDayChange, type CoinStatsFrame } from "../../launchpad-contract/market-stream.ts";
import { HOME_WINDOWS, type HomeWindow } from "./home.ts";
import { bpsOrNull, homeLaneStatSchema, usdOrNull, type HomeLaneStat } from "./home-lanes-wire.ts";

/**
 * The lanes with a time for each figure, for the tabs that ask (`home_lane_times` in a `set`, once the hello offers it).
 * Every other tab gets the plain numbers, where one time stands for all of them. Once no open tab is older than the
 * page that asks, this is the only kind and the plain merge goes.
 */
const ms = z.number().int().nonnegative();
export const DATED_FIGURES = ["m", "c", ...HOME_WINDOWS] as const;
export type DatedFigure = (typeof DATED_FIGURES)[number];

/**
 * A coin's plain numbers and `at`: when each of `m`, `c` and the windows was observed. One it leaves out is of `t`,
 * and 0 is a figure nobody dated or ever named. So an empty figure with a time is unknown since then, and nothing
 * older stands in for it. The stat is whole: it replaces the one held.
 */
export const homeLaneDatedStatSchema = homeLaneStatSchema.extend({ at: z.partialRecord(z.enum(DATED_FIGURES), ms) });
export type HomeLaneDatedStat = Readonly<z.infer<typeof homeLaneDatedStatSchema>>;

/** One figure as the stream last named it, and when. Null: it called the figure unknown. */
type Cell<T> = readonly [value: T | null, atMs: number];
/** What the stream has said of a coin. A figure it never named is absent, and the read's stands. */
export type HomeLaneSaid = Readonly<{
  k: number;
  t: number;
  m?: Cell<string>;
  c?: Cell<number>;
  w: Readonly<Partial<Record<HomeWindow, Cell<string>>>>;
  moves: Readonly<Partial<Record<HomeWindow, number | null>>>;
}>;
/** A coin as the API last read it. `priced`: its `t` is the price's time, not only the read's own clock. */
export type HomeLaneRead = Readonly<{ stat: HomeLaneStat; priced: boolean }>;

type Flow = NonNullable<NonNullable<CoinStatsFrame["windows"]>[HomeWindow]>;

/** A window's dollars when they are its total: with an unpriced trade they are a part of it. Undefined: the frame doesn't say. */
function totalOf(flow: Flow, known: Cell<string> | undefined): string | null | undefined {
  if (flow.trades === 0) return "0";
  if (flow.unpriced) return null;
  // An older server doesn't say whether a trade had no price, so its dollars never fill in a total called unknown.
  if (flow.volume_usd === undefined || (flow.unpriced === undefined && known?.[0] === null)) return undefined;
  return usdOrNull(flow.volume_usd);
}

function windowsAfter(held: HomeLaneSaid | undefined, frame: CoinStatsFrame): Pick<HomeLaneSaid, "w" | "moves"> {
  const [w, moves] = [{ ...held?.w }, { ...held?.moves }];
  for (const window of HOME_WINDOWS) {
    const flow = frame.windows?.[window];
    if (flow === undefined) continue;
    const total = flow && totalOf(flow, w[window]);
    if (total !== undefined) w[window] = [total, frame.timestamp_ms];
    if (flow === null || flow.change_bps !== undefined) moves[window] = bpsOrNull(flow?.change_bps);
  }
  return { w, moves };
}

/**
 * What the stream has said once `frame` is in: the newest checkpoint wins, and a figure the frame does not name stays
 * with its own time. A null market figure is unknown for a coin on the launchpad (its frames name a `lifecycle`), or
 * once the stream had it: for any other coin the stream may never keep it, and the read does.
 */
export function homeLaneSaidAfter(held: HomeLaneSaid | undefined, frame: CoinStatsFrame): HomeLaneSaid {
  const [k, t] = [frame.checkpoint, frame.timestamp_ms];
  if (held && (k < held.k || (k === held.k && t < held.t))) return held;
  const cell = <T>(known: Cell<T> | undefined, value: T | null | undefined): Cell<T> | undefined =>
    value === undefined || (value === null && !known && !frame.lifecycle) ? known : [value, t];
  const cap = frame.market === null ? null : frame.market?.market_cap_usd;
  const move = frameDayChange(frame) ?? (frame.market === null ? null : frameDayChange(frame));
  const [m, c] = [cell(held?.m, cap === undefined ? undefined : usdOrNull(cap)), cell(held?.c, move === undefined ? undefined : bpsOrNull(move))];
  return { k, t, ...(m && { m }), ...(c && { c }), ...windowsAfter(held, frame) };
}

/** The next read of a coin. One without a price's time, or with an earlier one, never takes a streamed coin back. */
export function homeLaneReadAfter(held: HomeLaneRead | undefined, stat: HomeLaneStat, clockMs: number, streamed: boolean): HomeLaneRead {
  const next = { stat, priced: stat.t !== clockMs };
  const pricedAt = (read: HomeLaneRead) => read.priced ? read.stat.t : -1;
  return streamed && held && pricedAt(held) > pricedAt(next) ? held : next;
}

/**
 * The plain numbers with each figure's own time. A figure is the stream's, value or unknown, unless the stream never
 * named it or the read has a value from after the stream's word: at the same moment the stream's word stands. A total
 * the stream calls unknown is not the read's to fill in, because the read doesn't say whether it leaves a trade out.
 */
export function datedHomeLaneStat(plain: HomeLaneStat, { stat: read, priced }: HomeLaneRead, said: HomeLaneSaid | undefined): HomeLaneDatedStat {
  const readAt = priced ? read.t : 0;
  const pick = <T>(theirs: T | null | undefined, cell: Cell<T> | undefined): Cell<T> =>
    cell && (theirs == null || readAt <= cell[1]) ? cell : [theirs ?? null, theirs == null ? 0 : readAt];
  const [m, c] = [pick(read.m, said?.m), pick(read.c, said?.c)];
  const at: Partial<Record<DatedFigure, number>> = {};
  const date = (figure: DatedFigure, atMs: number) => { if (atMs !== plain.t) at[figure] = atMs; };
  date("m", m[1]);
  date("c", c[1]);
  const w: Partial<Record<HomeWindow, [string | null, number | null]>> = {};
  for (const window of HOME_WINDOWS) {
    const [theirs, cell] = [read.w[window], said?.w[window]];
    const move = window === "24h" ? c[0] : said?.moves[window] ?? theirs?.[1] ?? null;
    if (!theirs && !cell && said?.moves[window] === undefined) continue;
    const total = cell?.[0] === null ? cell : pick(theirs?.[0], cell);
    w[window] = [total[0], move];
    date(window, total[1]);
  }
  return { ...plain, m: m[0], c: c[0], w, at };
}
