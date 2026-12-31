import { coinMarks } from "../coins/coin-catalog.ts";
import { APP_HOME_COLUMNS, type AppHomeColumn, type AppHomeCoin } from "./app-home.ts";

const FILTER_FIELDS = [
  "min_cap", "max_cap", "min_holders", "min_volume", "max_volume", "min_liquidity", "max_liquidity", "verified", "age_minutes", "progress_bps", "trade_seconds",
] as const;
type FilterField = (typeof FILTER_FIELDS)[number];

export type AppHomeLaneFilter = Readonly<Partial<Record<FilterField, number>>>;
export type AppHomeFilters = Readonly<Partial<Record<AppHomeColumn, AppHomeLaneFilter>>>;

const DOLLARS: ReadonlySet<FilterField> = new Set(["min_cap", "max_cap", "min_volume", "max_volume", "min_liquidity", "max_liquidity"]);
const ONLY_LANE: Partial<Record<FilterField, AppHomeColumn>> = {
  progress_bps: "graduating", trade_seconds: "graduated",
};
const MAX: Partial<Record<FilterField, number>> = {
  verified: 1, age_minutes: 43_200, trade_seconds: 86_400,
};

export function appHomeFilterParams(filters: AppHomeFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const column of APP_HOME_COLUMNS) {
    for (const field of FILTER_FIELDS) {
      const value = filters[column]?.[field];
      if (value !== undefined) params.set(`${column}_${field}`, value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 12 }));
    }
  }
  return params;
}

function parseFilterValue(column: AppHomeColumn, field: FilterField, values: readonly string[]): number {
  const raw = values[0]!;
  const value = Number(raw);
  const min = field === "verified" ? 1 : 0;
  const lane = ONLY_LANE[field];
  const whole = !DOLLARS.has(field);
  if (values.length !== 1 || (lane && lane !== column)
    || !/^\d{1,22}(\.\d{1,12})?$/.test(raw) || !Number.isFinite(value)
    || value < min || value > (MAX[field] ?? 1e22) || (whole && !Number.isInteger(value))) {
    throw new RangeError(`${column}_${field}`);
  }
  return value;
}

export function parseAppHomeFilters(params: URLSearchParams): AppHomeFilters {
  const filters: Partial<Record<AppHomeColumn, AppHomeLaneFilter>> = {};
  for (const column of APP_HOME_COLUMNS) {
    const filter: Partial<Record<FilterField, number>> = {};
    for (const field of FILTER_FIELDS) {
      const values = params.getAll(`${column}_${field}`);
      if (values.length > 0) filter[field] = parseFilterValue(column, field, values);
    }
    if (Object.keys(filter).length) filters[column] = filter;
  }
  return filters;
}

type FilterFacts = Readonly<{
  marketCapUsd: number | null;
  holders: number | null;
  volumeUsd: number | null;
  /** Real money in the coin's pool, or paid into its curve. */
  liquidityUsd: number | null;
  verified: boolean;
  launchedMs: number | null;
  progressBps: number | null;
  lastTradeMs: number | null;
}>;

/** The liquidity a row shows, in dollars: its pool's, or on a curve what buyers paid in. */
export function liquidityUsdOf({ pool_liquidity: pool, curve_liquidity: curve }: Pick<AppHomeCoin, "pool_liquidity" | "curve_liquidity">): number | null {
  const usd = pool?.usd ?? curve?.usd;
  return usd === undefined ? null : Number(usd);
}

/** A Home row as the lane filters read it: verified is the check it shows, and a sale's age is its opening. */
export function appHomeFilterFacts(coin: AppHomeCoin): FilterFacts {
  return {
    marketCapUsd: coin.market_cap_usd === null ? null : Number(coin.market_cap_usd),
    holders: coin.holders,
    volumeUsd: coin.volume_usd === null ? null : Number(coin.volume_usd),
    liquidityUsd: liquidityUsdOf(coin),
    verified: coinMarks(coin.coin_type, coin.verified_team).verified,
    launchedMs: coin.launched_ms ?? coin.sale?.start_ms ?? null,
    progressBps: coin.progress_bps,
    lastTradeMs: coin.last_trade_ms,
  };
}

export function matchesAppHomeLaneFilter(filter: AppHomeLaneFilter | undefined, facts: FilterFacts, clockMs: number): boolean {
  if (!filter) return true;
  const min = (value: number | null, bound?: number) => bound === undefined || (value !== null && value >= bound);
  const max = (value: number | null, bound?: number) => bound === undefined || (value !== null && value <= bound);
  return min(facts.marketCapUsd, filter.min_cap) && max(facts.marketCapUsd, filter.max_cap)
    && min(facts.holders, filter.min_holders)
    && min(facts.volumeUsd, filter.min_volume) && max(facts.volumeUsd, filter.max_volume)
    && min(facts.liquidityUsd, filter.min_liquidity) && max(facts.liquidityUsd, filter.max_liquidity)
    && (!filter.verified || facts.verified)
    && (filter.age_minutes === undefined || min(facts.launchedMs, clockMs - filter.age_minutes * 60_000))
    && min(facts.progressBps, filter.progress_bps)
    && (filter.trade_seconds === undefined || min(facts.lastTradeMs, clockMs - filter.trade_seconds * 1_000));
}
