/*
 * The filters a list has: Trending's, which run in the browser over the rows it has, and in words the ones that are on,
 * for Trending and for each of Launches' lanes.
 */
import { appHomeFilterFacts } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { capNumber, compactNumber, rangeText } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import type { FilterOn } from "#web/components/blast-ui/blocks/home/FiltersOn.tsx";
import { ANY, minutes, TRENDING_AGE } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";

import { NO_TAB_FILTER, PHONE_FILTER_KEYS, type LaneChoice, type LiveFigures, type TabFilter } from "./app-home-model.ts";
import { marketCapOf, moneyBehind } from "./home-coin-view.ts";
import type { TrendingCoin } from "./use-trending-page.ts";

/** One range's box after typing; an empty box drops its end. */
export function withRange(filter: TabFilter, id: string, end: "min" | "max", text: string): TabFilter {
  const next = { ...filter.ranges[id] };
  if (text) next[end] = text;
  else delete next[end];
  return { ...filter, ranges: { ...filter.ranges, [id]: next } };
}

/** A row's figure for each range id ("mc", "vol", "liq", and "age" in minutes); null when the read does not know it. */
export type RangeFigures = Readonly<Record<string, string | null>>;

/**
 * Whether a row passes a tab's Filters: each range with a readable end keeps rows inside it, and a
 * row whose figure is unknown fails a set range. Ends that do not read ("abc") filter nothing.
 */
export function passesTabFilter(filter: TabFilter, figures: RangeFigures): boolean {
  for (const [id, ends] of Object.entries(filter.ranges)) {
    const min = capNumber(ends.min);
    const max = capNumber(ends.max);
    if (min === null && max === null) continue;
    const raw = figures[id];
    const value = raw == null ? NaN : Number(raw);
    if (!Number.isFinite(value)) return false;
    if ((min !== null && value < min) || (max !== null && value > max)) return false;
  }
  return true;
}

/** A row's figures as Trending's Filters read them, volume in the list's window. */
export function rangeFigures(row: AppHomeCoin, figures: LiveFigures, nowMs: number): RangeFigures {
  const money = moneyBehind(row, figures);
  const { launchedMs } = appHomeFilterFacts(row);
  return {
    mc: marketCapOf(row, figures), vol: figures.volume.usd, liq: money === null ? null : String(money),
    age: launchedMs === null ? null : String((nowMs - launchedMs) / 60_000),
  };
}

/** Whether a Trending entry passes the Filters; a ranked-only entry has only its volume. */
export function passesTrendingFilter(filter: TabFilter, row: TrendingCoin, figuresOf: (coin: AppHomeCoin) => LiveFigures, nowMs: number): boolean {
  return passesTabFilter(filter, "activity" in row ? rangeFigures(row, figuresOf(row), nowMs)
    : { mc: null, vol: row.metrics.volume_complete ? row.metrics.volume_usd : null });
}

/** The picked age as its chip: the most minutes since a launch, or Any. */
export const ageOf = (filter: TabFilter): string => filter.ranges.age?.max ?? ANY;
export const withAge = (filter: TabFilter, age: string): TabFilter => withRange(filter, "age", "max", age === ANY ? "" : age);
/** Trending's age as a row of chips. */
export const ageRow = (filter: TabFilter) => ({ ...TRENDING_AGE, value: ageOf(filter) });

const under = (age: string) => `Under ${minutes(Number(age))} old`;

/** Trending's filters that are on, in the Filters' order. */
export function trendingFiltersOn(filter: TabFilter, timeframe: string, onChange: (next: TabFilter) => void): readonly FilterOn[] {
  const without = (id: string) => () => {
    const ranges = Object.fromEntries(Object.entries(filter.ranges).filter(([key]) => key !== id));
    onChange(Object.keys(ranges).length ? { ...filter, ranges } : NO_TAB_FILTER);
  };
  const money = [["mc", "MCap"], ["vol", `Vol ${timeframe}`], ["liq", "Liq"]].flatMap(([id, name]) => {
    const ends = filter.ranges[id!];
    const text = rangeText(capNumber(ends?.min), capNumber(ends?.max));
    return text ? [{ key: id!, label: `${name} ${text}`, onClear: without(id!) }] : [];
  });
  const age = ageOf(filter);
  return age === ANY ? money : [...money, { key: "age", label: under(age), onClear: without("age") }];
}

/** What a lane's chip says once it is on. */
const LANE_WORDS: Readonly<Partial<Record<string, (value: string) => string>>> = {
  win: under,
  vol: (value) => `Vol 24h $${compactNumber(Number(value))}+`,
  liq: (value) => `Liq $${compactNumber(Number(value))}+`,
  hold: (value) => `${compactNumber(Number(value))}+ holders`,
  prog: (value) => `${value}%+ bonded`,
  last: (value) => `Traded in ${Number(value) < 60 ? `${value}s` : minutes(Math.round(Number(value) / 60))}`,
};

/** A lane's filters that are on. Market cap's two ends are one. `notApplied`: the keys the rows do not go by. */
export function laneFiltersOn(column: AppHomeColumn, { rows, known }: LaneChoice, onChange: (next: LaneChoice) => void, notApplied?: ReadonlySet<string>): readonly FilterOn[] {
  const without = (...keys: readonly string[]) => () => {
    const gone = new Set(keys);
    onChange({ known, rows: Object.fromEntries(Object.entries(rows).filter(([key]) => !gone.has(key))) });
  };
  const cap = rangeText(capNumber(rows.mcMin), capNumber(rows.mcMax));
  const on: readonly FilterOn[] = [
    ...(cap ? [{ key: "mc", label: `MCap ${cap}`, onClear: without("mcMin", "mcMax") }] : []),
    ...PHONE_FILTER_KEYS[column].flatMap((key) => {
      const word = LANE_WORDS[key];
      const value = rows[key];
      return word !== undefined && value !== undefined && value !== ANY ? [{ key, label: word(value), onClear: without(key) }] : [];
    }),
    ...(known ? [{ key: "known", label: "Verified", onClear: () => onChange({ rows, known: false }) }] : []),
  ];
  return on.map((filter) => notApplied?.has(filter.key) ? { ...filter, notApplied: true } : filter);
}
