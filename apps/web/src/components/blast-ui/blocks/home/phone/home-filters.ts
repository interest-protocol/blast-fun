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

/** A row of chips. A number row also says how to label any value of its own (`format`). */
export type LaneFilterGroup = Readonly<{ key: string; label: string; options: readonly LaneFilterOption[]; format?: (n: number) => string }>;

/** A lane's rows, and whether it offers the Known dev box. */
export type LaneFilterSet = Readonly<{ known: boolean; groups: readonly LaneFilterGroup[] }>;

/** Every row's first chip: the filter is off. */
export const ANY = "any";

/** At most two decimals, with K, M or B from a thousand: 5000 is "5K", 1234567 is "1.23M". */
function compact(n: number): string {
  for (const [suffix, scale] of [["B", 1e9], ["M", 1e6], ["K", 1e3]] as const) {
    if (n >= scale) return `${Number((n / scale).toFixed(2))}${suffix}`;
  }
  return String(n);
}

const usd = (n: number) => `$${compact(n)}`;
const plus = (n: number) => `${compact(n)}+`;
const pct = (n: number) => `${n}%`;
/** Minutes as "15m", or as hours when whole ("1h", "24h"). */
const minutes = (n: number) => (n >= 60 && n % 60 === 0 ? `${n / 60}h` : `${n}m`);
/** Seconds as "45s", or as minutes or hours when whole ("5m", "1h"). */
const seconds = (n: number) => (n >= 60 && n % 60 === 0 ? minutes(n / 60) : `${n}s`);

function group(key: string, label: string, values: readonly number[], format: (n: number) => string): LaneFilterGroup {
  return { key, label, format, options: [{ value: ANY, label: "Any" }, ...values.map((n) => ({ value: String(n), label: format(n) }))] };
}

/**
 * A row's chips with `value` among them. A number the row does not offer (a desktop preset or a typed
 * market cap: the phone and the desktop share each lane's choice) gets a chip of its own, in number
 * order, so the phone shows the filter that applies and the trader can change or clear it.
 */
export function chipOptions(row: LaneFilterGroup, value: string): readonly LaneFilterOption[] {
  const n = Number(value);
  if (!row.format || value === ANY || !Number.isFinite(n) || row.options.some((option) => option.value === value)) return row.options;
  const chip = { value, label: row.format(n) };
  const at = row.options.findIndex((option) => option.value !== ANY && Number(option.value) > n);
  return at === -1 ? [...row.options, chip] : row.options.toSpliced(at, 0, chip);
}

export const LANE_FILTERS: Readonly<Record<PhoneLane, LaneFilterSet>> = {
  new: {
    known: true,
    groups: [
      group("win", "Launched within", [5, 15, 60, 1440], minutes),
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
      group("last", "Last trade within", [60, 300, 3600], seconds),
    ],
  },
};
