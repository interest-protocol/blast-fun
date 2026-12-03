/*
 * The phone Home's filter choices, as the board lists them. Each Launches lane filters on what
 * matters at its stage (age and dev share for New, bonding and volume for Graduating, trading for
 * Graduated); "any" is every lane row's first chip and means the filter is off. Trending sorts.
 */
import type { PhoneLane } from "./coin.ts";

/** Trending's Sort by chips; "trending" is the list's own order. */
export const TRENDING_SORT: LaneFilterGroup = {
  key: "sort",
  label: "Sort by",
  options: [
    { value: "trending", label: "Trending" },
    { value: "gainers", label: "Gainers" },
    { value: "volume", label: "Volume" },
    { value: "marketCap", label: "Market cap" },
    { value: "newest", label: "Newest" },
  ],
};

export type LaneFilterOption = Readonly<{ value: string; label: string }>;

export type LaneFilterGroup = Readonly<{ key: string; label: string; options: readonly LaneFilterOption[] }>;

/** A lane's rows, and whether it offers the Known dev box. */
export type LaneFilterSet = Readonly<{ known: boolean; groups: readonly LaneFilterGroup[] }>;

/** Every row's first chip: the filter is off. */
export const ANY = "any";

const usd = (n: number) => (n >= 1e6 ? `$${n / 1e6}M` : `$${n / 1e3}K`);
const plus = (n: number) => `${n >= 1000 ? `${n / 1000}K` : n}+`;
const pct = (n: number) => `${n}%`;

function group(key: string, label: string, values: readonly number[], format: (n: number) => string): LaneFilterGroup {
  return { key, label, options: [{ value: ANY, label: "Any" }, ...values.map((n) => ({ value: String(n), label: format(n) }))] };
}

/** A time row: the value in seconds or minutes as the lane counts it, the chip's short label. */
function timed(key: string, label: string, values: readonly (readonly [number, string])[]): LaneFilterGroup {
  return { key, label, options: [{ value: ANY, label: "Any" }, ...values.map(([n, text]) => ({ value: String(n), label: text }))] };
}

export const LANE_FILTERS: Readonly<Record<PhoneLane, LaneFilterSet>> = {
  new: {
    known: true,
    groups: [
      timed("win", "Launched within", [[5, "5m"], [15, "15m"], [60, "1h"], [1440, "24h"]]),
      group("mcMin", "Market cap min", [5e3, 10e3, 25e3], usd),
      group("mcMax", "Market cap max", [10e3, 25e3, 50e3], usd),
      group("hold", "Holders min", [10, 50, 100], plus),
      group("dev", "Dev holds max", [5, 10, 20], pct),
    ],
  },
  graduating: {
    known: false,
    groups: [
      group("prog", "Bonding progress min", [50, 75, 90], pct),
      group("mcMin", "Market cap min", [20e3, 35e3, 45e3], usd),
      group("mcMax", "Market cap max", [40e3, 50e3], usd),
      group("vol", "Volume 1h min", [1e3, 5e3, 10e3], usd),
      group("hold", "Holders min", [100, 250, 500], plus),
      group("top10", "Top 10 hold max", [20, 30, 40], pct),
    ],
  },
  graduated: {
    known: false,
    groups: [
      group("mcMin", "Market cap min", [75e3, 100e3, 150e3], usd),
      group("mcMax", "Market cap max", [100e3, 150e3, 250e3], usd),
      group("vol", "Volume 1h min", [2e3, 10e3, 25e3], usd),
      group("hold", "Holders min", [500, 1000, 1500], plus),
      timed("last", "Last trade within", [[60, "1m"], [300, "5m"], [3600, "1h"]]),
    ],
  },
};
