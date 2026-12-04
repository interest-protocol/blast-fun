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

/**
 * A row of chips. A number row also says how to label any value of its own (`format`); `exact` asks
 * for every digit, for a value whose short label is already a chip's.
 */
export type LaneFilterGroup = Readonly<{
  key: string;
  label: string;
  options: readonly LaneFilterOption[];
  format?: (n: number, exact?: boolean) => string;
}>;

/** A lane's rows, and whether it offers the Known dev box. */
export type LaneFilterSet = Readonly<{ known: boolean; groups: readonly LaneFilterGroup[] }>;

/** Every row's first chip: the filter is off. */
export const ANY = "any";

export const SCALES = [["K", 1e3], ["M", 1e6], ["B", 1e9]] as const;

/** How many characters a desktop market cap box holds (the board's rule). */
export const CAP_BOX_CHARS = 8;

/**
 * A number with at most two decimals and K, M or B from a thousand: 5000 is "5K", 1234567 is
 * "1.23M", and a value that rounds up to the next suffix takes it (999999 is "1M", not "1000K").
 */
export function compactNumber(n: number): string {
  let text = String(n);
  for (const [suffix, scale] of SCALES) {
    const scaled = Number((n / scale).toFixed(2));
    if (n >= scale || (scale > 1e3 && scaled >= 1)) text = `${scaled}${suffix}`;
  }
  return text;
}

const WHOLE = new Intl.NumberFormat("en-US");
const usd = (n: number, exact = false) => `$${exact ? WHOLE.format(n) : compactNumber(n)}`;
const plus = (n: number, exact = false) => `${exact ? WHOLE.format(n) : compactNumber(n)}+`;
const pct = (n: number) => `${n}%`;
/** Minutes as "15m", or as hours when whole ("1h", "24h"). */
const minutes = (n: number) => (n >= 60 && n % 60 === 0 ? `${n / 60}h` : `${n}m`);
/** Seconds as "45s", or as minutes or hours when whole ("5m", "1h"). */
const seconds = (n: number) => (n >= 60 && n % 60 === 0 ? minutes(n / 60) : `${n}s`);

function group(key: string, label: string, values: readonly number[], format: (n: number, exact?: boolean) => string): LaneFilterGroup {
  return { key, label, format, options: [{ value: ANY, label: "Any" }, ...values.map((n) => ({ value: String(n), label: format(n) }))] };
}

/**
 * A row's chips with each of `values` among them. A number the row does not offer (a desktop preset or
 * a typed market cap: the phone and the desktop share each lane's choice) gets a chip of its own, in
 * number order, so the phone shows the filter that applies and the trader can change or clear it. A
 * short label that is already a chip's is spelled out ("$10,004" beside "$10K").
 */
export function chipOptions(row: LaneFilterGroup, values: readonly string[]): readonly LaneFilterOption[] {
  const format = row.format;
  if (!format) return row.options;
  let options = row.options;
  for (const value of new Set(values)) {
    const n = Number(value);
    if (value === ANY || !Number.isFinite(n) || options.some((option) => option.value === value)) continue;
    const short = format(n);
    const chip = { value, label: options.some((option) => option.label === short) ? format(n, true) : short };
    // Any is not a number, so it never compares greater.
    const at = options.findIndex((option) => Number(option.value) > n);
    // Not `toSpliced`: Firefox has it from 115 and the floor is 111.
    options = at === -1 ? [...options, chip] : [...options.slice(0, at), chip, ...options.slice(at)];
  }
  return options;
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
