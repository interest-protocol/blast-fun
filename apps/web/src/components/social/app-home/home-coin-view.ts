/*
 * The Home read plus its live state, as the Home blocks draw a coin. Phone and desktop share the
 * field names (`PhoneCoin`, `DesktopCoin`); the desktop row also copies the full `address`.
 */
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { ago } from "@blast/core/lib/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { ANY, LANE_FILTERS } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { hasSpark } from "#web/components/blast-ui/kit/Sparkline.tsx";

import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import type { Trail } from "./app-home-live.ts";
import { changeText, type LaneChoice, type LiveFigures } from "./app-home-model.ts";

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
  age: string | null;
  /**
   * Launched inside the last 24 hours, so it cannot have a 24-hour move yet. It is the difference
   * between "nothing has happened" and "not enough time has passed", which a blank cell hides and
   * a bare dash still does not say. Computed from the launch time rather than read off the
   * formatted age, which is a display string and would break the moment its wording changed.
   */
  young: boolean;
  links: Readonly<{ x?: string; web?: string; telegram?: string }>;
  hot: boolean;
  verified: boolean;
  spark?: readonly number[];
  tick?: number;
}>;

const KIND: Readonly<Record<AppHomeColumn, HomeCoinView["kind"]>> = { new: "bonding", graduating: "graduating", graduated: "graduated" };

/** The change window every Home figure is quoted over. */
const CHANGE_WINDOW_MS = 86_400_000;

/** "+1.8%", "−6.0%", "0.0%"; no window suffix. A zero move is flat (neutral colour). */
export function changeView(bps: number | null): HomeCoinView["change"] {
  if (bps === null || !Number.isFinite(bps)) return null;
  const text = changeText(bps);
  return { text, dir: text.startsWith("+") ? "up" : text.startsWith("\u2212") ? "down" : "flat" };
}

/**
 * Whether the coin traded in the window at all.
 *
 * The server quotes the move in dollars: today's dollar price against the dollar price a day ago.
 * A curve that nobody traded still has two different dollar prices, because SUI moved between
 * them, so eight untraded coins all read exactly −3.2% — SUI's day, printed as theirs. A move
 * nobody made is not a move, so a coin with no trade in the window shows no percentage and says
 * why ("No trades in the last 24 hours"). The read counts the window's trades on every row; live
 * volume covers the seconds between the first trade and the next read.
 */
function tradedIn(row: AppHomeCoin, figures: Pick<LiveFigures, "volumeUsd">): boolean {
  return row.activity.events > 0 || Number(figures.volumeUsd ?? 0) > 0;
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
  const spark = [read, live].find(hasSpark);
  const links = row.links;
  return {
    key: homeCoinKey(row),
    href: homeCoinHref(row) ?? coinPagePath(row.coin_type),
    symbol: row.symbol,
    name: row.name,
    address: row.coin_type,
    logo: row.icon_url,
    kind: KIND[column],
    progress: column === "graduated" ? null : Math.max(0, Math.min(100, (figures.progressBps ?? 0) / 100)),
    priceUsd: figures.priceUsd,
    marketCap: shownCap === "—" ? null : shownCap,
    change: tradedIn(row, figures) ? changeView(figures.changeBps) : null,
    age: row.launched_ms === null ? null : ago(row.launched_ms, nowMs),
    young: row.launched_ms !== null && nowMs - row.launched_ms < CHANGE_WINDOW_MS,
    links: {
      ...(links.x ? { x: links.x } : {}),
      ...(links.website ? { web: links.website } : {}),
      ...(links.telegram ? { telegram: links.telegram } : {}),
    },
    hot,
    verified: row.verified_team === true,
    ...(spark ? { spark } : {}),
    ...(tick === undefined ? {} : { tick }),
  };
}

/** The lane rows' chips that a Home read or live figure can answer; the rest have no backend yet. */
export const PHONE_FILTER_KEYS: Readonly<Record<AppHomeColumn, readonly string[]>> = {
  new: ["win", "mcMin", "mcMax", "hold"],
  graduating: ["prog", "mcMin", "mcMax", "hold"],
  graduated: ["mcMin", "mcMax", "hold", "last"],
};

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
