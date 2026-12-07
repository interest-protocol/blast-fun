/*
 * The Home read plus its live state, as the Home blocks draw a coin. Phone and desktop share the
 * field names (`PhoneCoin`, `DesktopCoin`); the desktop row also copies the full `address`.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { ago } from "@blast/core/lib/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { ANY, LANE_FILTERS } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { hasSpark } from "#web/components/blast-ui/kit/sparkline-data.ts";

import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import type { Trail } from "./app-home-live.ts";
import { changeText, PHONE_FILTER_KEYS, type LaneChoice, type LiveFigures } from "./app-home-model.ts";

export type HomeCoinView = Readonly<{
  key: string;
  href: string;
  symbol: string;
  name: string;
  address: string;
  logo: string | null;
  kind: "bonding" | "graduating" | "graduated";
  progress: number | null;
  priceUsd: string | null;
  marketCap: string | null;
  change: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
  changeMissing: "no-trades" | "no-baseline";
  changePeriod: string;
  age: string | null;
  /**
   * Launched inside the change window, so it has no full-window move yet. It is the difference
   * between "nothing has happened" and "not enough time has passed", which a blank cell hides and
   * a bare dash still does not say. Computed from the launch time rather than read off the
   * formatted age, which is a display string and would break the moment its wording changed.
   */
  young: boolean;
  links: Readonly<{ x?: string; web?: string; telegram?: string }>;
  hot: boolean;
  verified: boolean;
  spark?: readonly number[];
  sparkPeriod?: "24h" | "Live";
  tick?: number;
}>;

const KIND: Readonly<Record<AppHomeColumn, HomeCoinView["kind"]>> = { new: "bonding", graduating: "graduating", graduated: "graduated" };

export const SPOKEN_WINDOW: Readonly<Record<HomeWindow, string>> = { "5m": "5 minutes", "1h": "1 hour", "6h": "6 hours", "24h": "24 hours" };
const WINDOW_MS: Readonly<Record<HomeWindow, number>> = { "5m": 300_000, "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000 };

export function isNewInWindow(launchedMs: number | null, nowMs: number, window: HomeWindow): boolean {
  return launchedMs !== null && nowMs - launchedMs < WINDOW_MS[window];
}

/** "+1.8%", "−6.0%", "0.0%"; no window suffix. A zero move is flat (neutral colour). */
export function changeView(bps: number | null): HomeCoinView["change"] {
  if (bps === null || !Number.isFinite(bps)) return null;
  const text = changeText(bps);
  return { text, dir: text.startsWith("+") ? "up" : text.startsWith("\u2212") ? "down" : "flat" };
}

/**
 * A dollar move can be SUI repricing, not coin trading. Positive evidence in a shorter window
 * also establishes activity in a longer window. Only full-pool counts from the exact period can
 * establish that nobody traded, and rank volume containing presale actions is not evidence.
 */
export function windowHasTrades(row: AppHomeCoin, figures: Pick<LiveFigures, "liveTradeWindow">, window: HomeWindow): boolean | null {
  const duration = WINDOW_MS[window];
  if (figures.liveTradeWindow !== null && WINDOW_MS[figures.liveTradeWindow] <= duration) return true;
  const { activity } = row;
  if (row.last_trade_ms !== null && row.last_trade_ms >= activity.to_ms - duration) return true;
  if (WINDOW_MS[activity.window] > duration) return null;
  if (activity.buyers > 0 || activity.sellers > 0 || Number(row.dex_volume?.usd ?? 0) > 0) return true;
  if (activity.backers === 0 && activity.claimers === 0 && Number(row.volume_usd) > 0) return true;
  const fullPoolWindow = activity.scope === "pool" && activity.window === window && activity.to_ms - activity.from_ms >= duration;
  return fullPoolWindow ? false : null;
}

/**
 * The market cap shown. A bonding coin whose read has no cap yet but has a price takes price ×
 * live supply, the same product the server uses, so every bonding coin shows one once priced.
 */
export function marketCapOf(row: AppHomeCoin, figures: Pick<LiveFigures, "marketCapUsd" | "priceUsd">): string | null {
  if (figures.marketCapUsd !== null) return figures.marketCapUsd;
  const supply = row.live_inputs?.circulating_supply;
  if (!figures.priceUsd || !supply || supply === "0") return null;
  const cap = Number(figures.priceUsd) * (Number(supply) / 10 ** row.decimals);
  return Number.isFinite(cap) && cap > 0 ? cap.toFixed(2) : null;
}

export type HomeCoinViewContext = Readonly<{
  column: AppHomeColumn;
  hot: boolean;
  nowMs: number;
  /** Counts this coin's live updates (`useFigureTicks`). */
  tick?: number;
  /** The coin's live market-cap line, when the read has no sparkline. */
  trail?: Trail;
}>;

export function homeCoinView(row: AppHomeCoin, figures: LiveFigures, { column, hot, nowMs, tick, trail }: HomeCoinViewContext): HomeCoinView {
  const cap = marketCapOf(row, figures);
  const shownCap = cap === null ? null : readableUsd(cap);
  // The read's own history when it has enough of one, else the line this session has watched build
  // up. Both go through the kit's one gate: a coin with two or three points draws the same straight
  // ramp as every other, so a line nobody can read anything from is better not drawn at all.
  const read = row.spark.map(([, price]) => Number(price));
  const live = trail?.map(([, value]) => value);
  const history = hasSpark(read);
  const spark = history ? read : hasSpark(live) ? live : undefined;
  const links = row.links;
  const progress = row.curve && column !== "graduated" ? figures.progressBps : null;
  const window = figures.changeWindow;
  const traded = windowHasTrades(row, figures, window);
  return {
    key: homeCoinKey(row),
    href: homeCoinHref(row) ?? coinPagePath(row.coin_type),
    symbol: row.symbol,
    name: row.name,
    address: row.coin_type,
    logo: row.icon_url,
    kind: KIND[column],
    progress: progress === null ? null : Math.max(0, Math.min(100, progress / 100)),
    priceUsd: figures.priceUsd,
    marketCap: shownCap === "—" ? null : shownCap,
    change: traded === true ? changeView(figures.changeBps) : null,
    changeMissing: traded === false ? "no-trades" : "no-baseline",
    changePeriod: SPOKEN_WINDOW[window],
    age: row.launched_ms === null ? null : ago(row.launched_ms, nowMs),
    young: isNewInWindow(row.launched_ms, nowMs, window),
    links: {
      ...(links.x ? { x: links.x } : {}),
      ...(links.website ? { web: links.website } : {}),
      ...(links.telegram ? { telegram: links.telegram } : {}),
    },
    hot,
    verified: row.verified_team === true,
    ...(spark ? { spark, sparkPeriod: history ? "24h" : "Live" } : {}),
    ...(tick === undefined ? {} : { tick }),
  };
}

/** The lane's Filters sheet groups this Home can apply honestly, in the board's order. */
export function phoneFilterGroups(column: AppHomeColumn) {
  const keys = new Set(PHONE_FILTER_KEYS[column]);
  return LANE_FILTERS[column].groups.filter((group) => keys.has(group.key));
}

export function choiceOn(column: AppHomeColumn, choice: LaneChoice): boolean {
  return PHONE_FILTER_KEYS[column].some((key) => (choice.rows[key] ?? ANY) !== ANY) || (LANE_FILTERS[column].known && choice.known);
}

/**
 * A lane's rows under its Filters sheet choices, on the figures as shown. Market cap, holders and
 * progress are live; launch age and last trade come from the read.
 */
export function phoneFilter(
  rows: readonly AppHomeCoin[], column: AppHomeColumn, choice: LaneChoice, nowMs: number,
  figures: (row: AppHomeCoin) => Pick<LiveFigures, "marketCapUsd" | "priceUsd" | "holders" | "progressBps">,
): readonly AppHomeCoin[] {
  const keys = new Set(PHONE_FILTER_KEYS[column]);
  const chip = (key: string) => {
    const value = keys.has(key) ? choice.rows[key] : undefined;
    return value === undefined || value === ANY ? null : Number(value);
  };
  const win = chip("win");
  const mcMin = chip("mcMin");
  const mcMax = chip("mcMax");
  const hold = chip("hold");
  const prog = chip("prog");
  const last = chip("last");
  const known = LANE_FILTERS[column].known && choice.known;
  if ([win, mcMin, mcMax, hold, prog, last].every((value) => value === null) && !known) return rows;
  return rows.filter((row) => {
    const shown = figures(row);
    const cap = Number(marketCapOf(row, shown) ?? Number.NaN);
    if (win !== null && (row.launched_ms === null || nowMs - row.launched_ms > win * 60_000)) return false;
    if (last !== null && (row.last_trade_ms === null || nowMs - row.last_trade_ms > last * 1_000)) return false;
    if (mcMin !== null && !(cap >= mcMin)) return false;
    if (mcMax !== null && !(cap <= mcMax)) return false;
    if (hold !== null && !((shown.holders ?? -1) >= hold)) return false;
    if (prog !== null && !((shown.progressBps ?? -1) >= prog * 100)) return false;
    if (known && !row.known_deployer) return false;
    return true;
  });
}
