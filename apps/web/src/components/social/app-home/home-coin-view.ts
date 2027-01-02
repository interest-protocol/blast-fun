/*
 * The Home read plus its live state, as the Home blocks draw a coin. Phone and desktop share the
 * field names (`PhoneCoin`, `DesktopCoin`); the desktop row also copies the full `address`.
 */
import { coinMarks, coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS as WINDOW_MS, volumeWindowStartMs, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";
import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { ago, agoText, shortQty, timeUntil } from "@blast/core/lib/format.ts";
import type { SaleRaise } from "#web/components/blast-ui/blocks/home/sale-raise.ts";
import { readableUsd, readableUsdPrice, readableUsdWhole } from "#web/lib/market-format.ts";
import { movePeriod, shorterPeriod } from "#web/lib/home-window.ts";
import { ANY, LANE_FILTERS } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import type { Move } from "#web/components/blast-ui/kit/Delta.tsx";
import { hasSpark } from "#web/components/blast-ui/kit/sparkline-data.ts";
import type { RecentHolderChange } from "#web/components/blast-ui/blocks/home/holder-count-text.ts";
import type { CoinActivityView } from "#web/components/blast-ui/blocks/home/CoinActivity.tsx";
import type { CoinCreator, CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { HeldFigures, Standouts } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { hasVolume } from "#web/components/blast-ui/blocks/home/card-figures.ts";
import { sameCoin, writtenCoin } from "#web/components/blast-ui/blocks/home/same-coin.ts";

import { homeCoinHref, homeCoinKey, raiseFigures, rankVolume, SPOKEN_WINDOW, usdText, usdVolumeText } from "../coin-home/home-model.ts";
import type { CompactCoin } from "../coin-home/use-home-rank.ts";
import { THIN_POOL_USD } from "../bonding/coin-risk.ts";
import { recentVolumeOf, type TapeTrades, type Trail } from "./app-home-live.ts";
import { changeText, PHONE_FILTER_KEYS, type LaneChoice, type LiveFigures } from "./app-home-model.ts";
import type { RowBuy } from "./phone-home-model.ts";
import type { RankedTrendingCoin } from "./use-trending-page.ts";
import { coinStatsOf, creatorView, type WindowTrades } from "./trader-stats.ts";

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
  /** The price of a coin with no market cap here (SUI, for one), shown where others show the cap; null while it has none. */
  soloPrice?: string | null;
  /** Why its market cap is marked (`thinCapOf`). */
  thinCap?: string;
  holders: number | null;
  holderChange?: RecentHolderChange;
  /** The move as shown, with the basis points it was drawn from; null when nobody traded the coin in its window. */
  change: Move & Readonly<{ bps: number }> | null;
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
  /** The figures at the top of the coin's lane (`laneStandouts`), drawn in bold. */
  standout?: Standouts | undefined;
  held?: HeldFigures;
  links: Readonly<{ x?: string; web?: string; telegram?: string }>;
  hot: boolean;
  verified: boolean;
  verifiedCommunity?: boolean;
  postQuantum?: string;
  /** A presale raising now (`saleRaise`): the row is tagged, leads with its fill and shows the raise, and its one action is commit. */
  presale?: SaleRaise;
  spark?: readonly number[];
  /** Only observed prices may animate together. Quiet lines and percentage-only slopes have no series. */
  sparkSeries?: string;
  /** The line's window: the change's own window, "Live" for the screen's observed trail, or "Past" for the last line seen (`pastLine`). */
  sparkPeriod?: HomeTrendingWindow | "Live" | "Past";
  /** What the line covers when that is not its window: a coin recorded for less than a day ("3h"), a past line's reach ("12d"). */
  sparkSpan?: string;
  /** The line's colour: the change's when both cover one window, neutral over another window. */
  sparkTrend?: "up" | "down" | "flat";
  tick?: number;
  activity?: CoinActivityView;
  /** TX, net flow, holder shares, liquidity, fees and pros; each absent when there is nothing to show. */
  stats?: CoinStats;
  /** The full read has not landed yet (a rank-frame row): stats and the creator draw their placeholders. */
  statsPending?: boolean;
  /** Who launched it; absent when the creator is unknown. */
  creator?: CoinCreator;
}>;

const KIND: Readonly<Record<AppHomeColumn, HomeCoinView["kind"]>> = { new: "bonding", graduating: "graduating", graduated: "graduated" };

export { SPOKEN_WINDOW };
const utcTime = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function tradeSidesLabel({ buys, sells }: Pick<TapeTrades, "buys" | "sells">, window: HomeTrendingWindow): string {
  const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
  return `${count(buys, "buy", "buys")} and ${count(sells, "sell", "sells")} in the last ${SPOKEN_WINDOW[window]}`;
}

/** The window's total trades, curve and DEX together, as a sentence. */
export function tradeCountLabel(count: number, window: HomeTrendingWindow): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "trade" : "trades"} in the last ${SPOKEN_WINDOW[window]}`;
}

export function isNewInWindow(launchedMs: number | null, nowMs: number, window: HomeTrendingWindow): boolean {
  return launchedMs !== null && nowMs - launchedMs < WINDOW_MS[window];
}

/** "+1.8%", "−6.0%", "0.0%"; no window suffix. A zero move is flat (neutral colour). */
export function changeView(bps: number | null): HomeCoinView["change"] {
  if (bps === null || !Number.isFinite(bps)) return null;
  const text = changeText(bps);
  return { text, bps, dir: text.startsWith("+") ? "up" : text.startsWith("\u2212") ? "down" : "flat" };
}

/**
 * A dollar move can be SUI repricing, not coin trading. Positive evidence in a shorter window
 * also establishes activity in a longer window. Only full-pool counts from the exact period can
 * establish that nobody traded, and rank volume containing presale actions is not evidence.
 */
export function windowHasTrades(row: AppHomeCoin, figures: Pick<LiveFigures, "liveTradeWindow" | "dexTrades" | "dexAsOfMs" | "volume">, window: HomeTrendingWindow, nowMs?: number): boolean | null {
  const duration = WINDOW_MS[window];
  if (figures.liveTradeWindow !== null && WINDOW_MS[figures.liveTradeWindow] <= duration) return true;
  const { activity } = row;
  const selectedDex = WINDOW_MS[figures.volume.window] <= duration ? figures.dexAsOfMs : null;
  const end = windowEnd(activity.to_ms, selectedDex, nowMs);
  if (end === null) return null;
  const start = end - duration;
  if (row.last_trade_ms !== null && row.last_trade_ms >= start) return true;
  if (selectedDex !== null && (figures.dexTrades ?? 0) > 0 && dexCountInside(selectedDex, figures.volume.window, start)) return true;
  const hour = window === "1h" ? hourCountVerdict(row, start, end, nowMs) : null;
  if (hour !== null) return hour;
  if (WINDOW_MS[activity.window] > duration) return null;
  if (activity.from_ms >= start && (activity.buyers > 0 || activity.sellers > 0)) return true;
  if (hasReadVolume(row, figures, selectedDex, start)) return true;
  return noTradesVerdict(row, figures, window);
}

/**
 * A day read's count over the last hour (Trending's hour column beside the day): a positive count proves
 * the hour; a fresh zero on a DEX market says nobody traded in it (its curve's last trade is checked first).
 */
function hourCountVerdict(row: AppHomeCoin, start: number, end: number, nowMs: number | undefined): boolean | null {
  const hour = row.dex_swaps_1h;
  if (!hour) return null;
  // A swap counted early in the read's hour leaves the screen's hour as the clock moves on, so the count
  // proves the hour only while its first minute is still inside the screen's hour.
  const screenStart = Math.max(start, (nowMs ?? 0) - WINDOW_MS["1h"]);
  if ((hour.count ?? 0) > 0 && dexCountInside(hour.to_ms, "1h", screenStart)) return true;
  // The count starts at its first whole minute, so a zero says nothing unless that minute covers the hour's start.
  const coversHour = volumeWindowStartMs(hour.to_ms, "1h") <= start + DEX_COUNT_START_SLACK_MS;
  // A zero says nothing about swaps after its cut, so it lapses once a refresh is overdue (a row kept after a failed one).
  const fresh = hour.to_ms >= end - DEX_COUNT_START_SLACK_MS && hour.to_ms >= (nowMs ?? 0) - HOUR_ZERO_FRESH_MS;
  return hour.count === 0 && isDexMarket(row) && coversHour && fresh ? false : null;
}

/** How long a zero hour count stands on screen: one 30 s board refresh (`use-home-board.ts`) and a margin for a slow one. */
const HOUR_ZERO_FRESH_MS = 45_000;

/** What says where a coin trades. A rank row carries no curve, so that field is optional, not absent-means-no-curve. */
type MarketFacts = Readonly<{
  venue: AppHomeCoin["venue"];
  lifecycle: AppHomeCoin["lifecycle"];
  presale_id: AppHomeCoin["presale_id"];
  curve?: AppHomeCoin["curve"];
}>;

/**
 * The coin trades on a DEX pool rather than on its Blast curve, which decides every figure a pool
 * has and a curve does not, and the Graduated lane (`rankedHomeColumn`).
 *
 * Venue `"blast_curve"` is the curve itself, so there the curve's own word is the whole answer, and
 * a row with no curve to speak — a rank row — is not a pool. A live frame flips a graduating coin's
 * lifecycles and keeps `blast_curve` until the next read (`closedCurve`, `app-home-live.ts`). It can show
 * the graduated state, but trade actions wait for a confirmed pool row.
 *
 * Any other migrator venue means a real pool: for an ecosystem coin that was never a Blast launch
 * as much as for one that graduated into it. It outranks a `curve` row that has not caught up,
 * since the venue comes from the graduated vault.
 *
 * The one thing a migrator venue does not mean is a pool that does not exist yet. A Blast sale
 * names the venue it will migrate to when it is created, so that venue sits on a sale that is still
 * raising. Read as a pool, such a sale needed a covered DEX zero before Home would say nobody
 * traded, so a sale nobody had committed to reported its comparison unavailable instead of saying
 * so (`noTradesVerdict`). Its commitments were never trades either way (`trackedTrades` turns any
 * row with backers down), which is the half of this that `lifecycle` read alone already got wrong
 * for curves in #540: a launch says `"migrated"` from the moment its coin exists on chain.
 */
export function isDexMarket(row: MarketFacts): boolean {
  if (row.venue === "blast_curve") return row.curve?.lifecycle === "migrated";
  if (isMigratorVenue(row.venue)) return !saleStillRaising(row);
  return row.lifecycle === "migrated" && !onItsOwnCurve(row);
}

/** Where a pressed coin is, for its opening frame. A coin on its curve has the source lifecycle `migrated` too. */
export const openingKind = (row: MarketFacts) => isDexMarket(row) ? "graduated" : "bonding";

/** A missing launch ID means an unread payout only for a coin still on its Blast curve. */
export function hasBondingCurve(row: MarketFacts & Pick<AppHomeCoin, "launch_id">): boolean {
  return !isDexMarket(row) && (row.venue === "blast_curve" || !!row.curve || !!row.launch_id);
}

/**
 * A Blast sale that has not migrated: it has a sale of its own, and its launch lifecycle has not
 * reached `"migrated"`. Only a sale can be in this position, because only a sale names its
 * migration venue before there is a pool at it.
 */
function saleStillRaising(row: MarketFacts): boolean {
  return row.presale_id !== null && row.lifecycle !== "migrated";
}

/**
 * The coin still trades on its Blast curve: it has one, and that curve has not migrated. A curve
 * filling (`opening_round`, `live`) and one full and waiting to migrate (`migration_ready`) both
 * count, because neither has a DEX pool yet. Only a `migrated` curve, or none at all, is behind the
 * coin. Named apart from the server's `isFillingCurve` (`home/coins.ts`), which excludes
 * `opening_round` and is used for a different question.
 */
function onItsOwnCurve(row: Pick<MarketFacts, "curve">): boolean {
  const lifecycle = row.curve?.lifecycle;
  return lifecycle !== undefined && lifecycle !== null && lifecycle !== "migrated";
}

/** Only full-pool counts from the exact period say nobody traded; a DEX market needs its own zero. */
function noTradesVerdict(row: AppHomeCoin, figures: Pick<LiveFigures, "dexTrades" | "dexAsOfMs" | "volume">, window: HomeTrendingWindow): false | null {
  const { activity } = row;
  const dexMarket = isDexMarket(row);
  if (dexMarket && (figures.volume.window !== window || figures.dexTrades !== 0 || (figures.dexAsOfMs ?? 0) < activity.to_ms)) return null;
  const fullPoolWindow = activity.scope === "pool" && activity.window === window && activity.to_ms - activity.from_ms >= WINDOW_MS[window];
  return fullPoolWindow ? false : null;
}

/**
 * Where the window ends. A lane-only row carries an undated activity window (`to_ms` 0). Measured
 * from 0 the window reaches back to 1970, any old trade vouches for today, and a curve that sat
 * still all day shows SUI's own move as its change. Date it at the screen's clock, or say nothing.
 */
function windowEnd(activityTo: number, selectedDex: number | null, nowMs: number | undefined): number | null {
  const end = Math.max(activityTo > 0 ? activityTo : nowMs ?? 0, selectedDex ?? 0);
  return end > 0 ? end : null;
}

/** How far before the window a DEX count's first minute may begin: the indexer's clock trails the read's by under a second. */
const DEX_COUNT_START_SLACK_MS = 5_000;

/**
 * Whether a DEX count cut at `to` lies inside the window from `start`. The server counts whole minutes
 * from the first at or after `to − window`; when a minute boundary falls inside the indexer's lag, that
 * first minute begins just before `start`, so it may begin up to the slack early.
 */
function dexCountInside(to: number, window: HomeTrendingWindow, start: number): boolean {
  return volumeWindowStartMs(to, window) >= start - DEX_COUNT_START_SLACK_MS;
}

function hasReadVolume(row: AppHomeCoin, figures: Pick<LiveFigures, "volume">, selectedDex: number | null, start: number): boolean {
  const { activity, dex_swaps: swaps } = row;
  if (selectedDex !== null && activity.window === figures.volume.window) return false;
  if (swaps) {
    return dexCountInside(swaps.to_ms, activity.window, start) &&
      ((swaps.count ?? 0) > 0 || Number(row.dex_volume?.usd ?? 0) > 0);
  }
  if (activity.to_ms - WINDOW_MS[activity.window] < start) return false;
  if (Number(row.dex_volume?.usd ?? 0) > 0) return true;
  return activity.backers === 0 && activity.claimers === 0 && Number(row.volume_usd) > 0;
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
  /** The figures that stand out in the coin's lane (`laneStandouts`), drawn in bold on a row. */
  standout?: Standouts;
  /** The viewer's own figures, in a list of their positions. */
  held?: HeldFigures;
}>;

/**
 * Which values stand out in one lane: at least twice the median of the lane's positive values. The
 * median, not the mean, so one whale coin does not make every other coin look ordinary. Two values
 * cannot clear twice their own median, so a lane needs three to compare. A value below `floor`
 * never stands out, so a quiet lane does not emphasize 2 holders beside coins with 1.
 */
export function standoutValues(values: readonly (number | string | null | undefined)[], floor = 0): boolean[] {
  const numbers = values.map(Number);
  const positive = numbers.filter((value) => value > 0).sort((a, b) => a - b);
  if (positive.length < 2) return values.map(() => false);
  const middle = positive.length >> 1;
  const median = positive.length % 2 ? positive[middle]! : (positive[middle - 1]! + positive[middle]!) / 2;
  const bar = Math.max(2 * median, floor);
  return numbers.map((value) => value > 0 && value >= bar);
}

/**
 * Use weight to mark relative activity on every Home list (a lane, Trending, Following). Every figure
 * a row shows turns bold when it is at the top of its list: market cap, a rise (a fall never does),
 * holders, volume, buys and pool liquidity.
 * Each needs a minimum first (Jose, 2026-12-09), so tiny figures in a quiet lane stay white.
 */
type ChangeOf = (row: AppHomeCoin, figure: LiveFigures) => number | null | undefined;
const ownMove: ChangeOf = (row, figure) => comparableMove(row, figure, windowHasTrades(row, figure, figure.changeWindow));

const STANDOUT_FLOOR = { marketCap: 1_000, change: 1_000, holders: 10, volume: 100, buys: 3, liquidity: 1_000 } as const;

const tickerOf = ({ symbol }: Pick<AppHomeCoin, "symbol">) => symbol.toUpperCase();
/** The tickers more than one of these coins has. */
function sharedTickers(rows: readonly Pick<AppHomeCoin, "symbol">[]): ReadonlySet<string> {
  const tickers = rows.map(tickerOf);
  return new Set(tickers.filter((ticker, index) => tickers.indexOf(ticker) !== index));
}

/**
 * `changeOf` picks the move a row's change cell shows, when that is not the figure's own (Trending
 * shows the selected timeframe's move, or nothing), so weight never ranks a hidden figure.
 */
export function laneStandouts(rows: readonly AppHomeCoin[], figures: readonly LiveFigures[], changeOf: ChangeOf = ownMove): Standouts[] {
  const of = (key: keyof typeof STANDOUT_FLOOR, pick: (row: AppHomeCoin, figure: LiveFigures) => number | string | null | undefined) =>
    standoutValues(rows.map((row, index) => pick(row, figures[index]!)), STANDOUT_FLOOR[key]);
  const marketCap = of("marketCap", (row, figure) => marketCapOf(row, figure));
  // Basis points: a rise of at least 10%.
  const change = of("change", changeOf);
  const holders = of("holders", (_, figure) => figure.holders);
  const volume = of("volume", (_, figure) => figure.volume.usd);
  // The buys the activity line draws: from the trade count's own reading, so the standout never lands on a hidden figure.
  const buys = of("buys", (row, figure) => windowTrades(row, figure, figure.volume.window)?.buys);
  const liquidity = of("liquidity", (row) => currentPoolLiquidity(row)?.usd);
  const shared = sharedTickers(rows);
  return rows.map((row, index) => ({
    ...(shared.has(tickerOf(row)) && { sharesTicker: true }),
    marketCap: marketCap[index], change: change[index], holders: holders[index],
    volume: volume[index], buys: buys[index], liquidity: liquidity[index],
  }));
}

/**
 * The standouts of a mixed Home list (Trending, Following), keyed by `homeCoinKey`, so a reordered
 * view still finds each row's own. A ranked-only row has no figures yet, so it stays out of the
 * comparison of those, and says only whether its ticker is another's too.
 */
export function listStandouts(rows: readonly (AppHomeCoin | RankedTrendingCoin)[], figuresOf: (row: AppHomeCoin) => LiveFigures, changeOf?: ChangeOf): Map<string, Standouts> {
  const full = rows.filter((row): row is AppHomeCoin => "activity" in row);
  const standouts = laneStandouts(full, full.map((row) => figuresOf(row)), changeOf);
  const shared = sharedTickers(rows);
  const all = new Map<string, Standouts>(full.map((row, index) => [homeCoinKey(row), standouts[index]!]));
  for (const row of rows) if (shared.has(tickerOf(row))) all.set(homeCoinKey(row), { ...all.get(homeCoinKey(row)), sharesTicker: true });
  return all;
}

/**
 * Read points a shorter window needs before it draws its own line. The read's day line steps every
 * 30 minutes, so an hour holds 3 or 4 of them, and a live tick on top would reach the drawing
 * minimum and flip the line between the day and a 4-point stub on every tick. Six read points is
 * more than a 30-minute line can put in an hour, so the choice comes from the read alone.
 */
const WINDOW_LINE_POINTS = 6;

/**
 * The row's line over the same window as the change beside it, so a +0.1% 1h never sits on a red
 * 24h line. The read's points cover the day; a shorter window draws its own line only when the read
 * holds enough points inside it (`WINDOW_LINE_POINTS`), else the whole day's line stands in with
 * its own period, then the screen's observed trail, then the move alone, else the last line seen
 * (`pastLine`), as for a coin nobody traded for a day: only a presale still raising has no line. The live
 * price, when it is newer than the read, ends whichever line was chosen, and the window ends at it.
 */
function coinSpark(row: AppHomeCoin, figures: LiveFigures, trail: Trail | undefined, nowMs: number, move: number | null): SparkLine {
  if (saleRaise(row, nowMs)) return {};
  if (figures.quiet) return pastLine(row, nowMs);
  const window = figures.changeWindow;
  const last = row.spark.at(-1);
  const price = Number(figures.priceUsd);
  const fresh = last !== undefined && figures.asOfMs !== null && figures.asOfMs > last[0] && Number.isFinite(price) && price > 0;
  const prices = (shape: SparkLine) => ({ ...shape, sparkSeries: `${homeCoinKey(row)}:${shape.sparkPeriod}` });
  const line = (points: AppHomeCoin["spark"]) => [...points.map(([, value]) => Number(value)), ...(fresh ? [price] : [])];
  if (last && window !== "24h") {
    const from = (fresh ? figures.asOfMs! : last[0]) - WINDOW_MS[window];
    const inWindow = row.spark.filter(([at]) => at >= from);
    if (inWindow.length >= WINDOW_LINE_POINTS) return prices({ spark: line(inWindow), sparkPeriod: window });
  }
  const day = line(row.spark);
  if (hasSpark(day)) return prices(dayLine(row, day, nowMs));
  const observed = trail?.map(([, value]) => value);
  if (hasSpark(observed)) return prices({ spark: observed, sparkPeriod: "Live" });
  const opening = openingLine(row, figures, nowMs);
  if (opening) return prices(opening);
  if (row.past_line || !move) return pastLine(row, nowMs);
  // The change is known without its prices: never a level line beside "+1.8%".
  const ends = [10_000, 10_000 + move];
  return window === "24h" ? dayLine(row, ends, nowMs) : { spark: ends, sparkPeriod: window };
}

type SparkLine = Pick<HomeCoinView, "spark" | "sparkPeriod" | "sparkSpan" | "sparkSeries">;

function dayLine(row: AppHomeCoin, spark: readonly number[], nowMs: number): SparkLine {
  const sparkSpan = shorterPeriod(row, "24h", nowMs);
  return { spark, sparkPeriod: "24h", ...(sparkSpan && { sparkSpan }) };
}

/**
 * The last line seen: the coin's last trading minutes, its last price held level to now. It is in the quote coin,
 * where no trade means no move; the read's USD points would only draw the quote's own drift. A coin nobody ever
 * traded is level at its opening price.
 */
function pastLine(row: AppHomeCoin, nowMs: number): SparkLine {
  const past = row.past_line;
  return {
    spark: [...(past?.closes_bps ?? [10_000]), 10_000], sparkPeriod: "Past",
    sparkSpan: past ? ago(past.from_ms, nowMs) : shorterPeriod(row, "24h", nowMs) ?? "24h",
  };
}

/** For sparse markets the indexed opening and closing marks can survive without intraday buckets. */
function openingLine(row: AppHomeCoin, figures: LiveFigures, nowMs: number): SparkLine | null {
  const inputs = row.live_inputs;
  const close = Number(figures.priceUsd);
  const at = figures.asOfMs;
  if (!inputs || at == null || !Number.isFinite(close) || close <= 0 || at > nowMs) return null;
  const from = row.change_24h_from_ms ?? nowMs - WINDOW_MS["24h"];
  const until = inputs.open_24h_until_ms ?? inputs.baselines_until_ms;
  const open = Number(inputs.open_24h_usd);
  if (nowMs < until && at > from && open > 0 && Number.isFinite(open)) {
    return dayLine(row, [open, close], nowMs);
  }
  return null;
}

/**
 * The line's colour. Over the change's own window it takes the change's colour, so the two never
 * disagree; over another window (the day line standing in for 1h, the last line seen) it stays neutral,
 * because a red day beside a green hour reads as a contradiction; the observed trail colours itself.
 */
function sparkView(spark: SparkLine, window: HomeTrendingWindow, changeBps: number | null): SparkLine & Pick<HomeCoinView, "sparkTrend"> {
  if (!spark.sparkPeriod || spark.sparkPeriod === "Live") return spark;
  if (spark.sparkPeriod !== window) return { ...spark, sparkTrend: "flat" };
  // A flat move is a colour too: left unset, the line reads its own values and paints a green or
  // red slope beside a `0.0%`, which is the disagreement this function exists to prevent.
  const dir = changeView(changeBps)?.dir;
  return dir === undefined ? spark : { ...spark, sparkTrend: dir };
}

export function currentPoolLiquidity(row: Pick<AppHomeCoin, "pool_liquidity" | "pool_key">): AppHomeCoin["pool_liquidity"] {
  const liquidity = row.pool_liquidity;
  // Trending's read names no pool of its own (`homeRow`): its figure is the row's current pool already.
  return row.pool_key == null || liquidity?.pool_key === row.pool_key ? liquidity : undefined;
}

function poolLiquidityView(row: AppHomeCoin) {
  const liquidity = currentPoolLiquidity(row);
  if (!liquidity) return undefined;
  const text = readableUsdWhole(liquidity.usd);
  if (text === "—") return undefined;
  const venue = liquidity.pool_key.startsWith("cetus:") ? "Cetus" : "Bluefin";
  return { text, label: `${venue} pool liquidity: ${text}` };
}

/** Buys and sells, shown only when they come from the trade count's own observation (`windowTrades`). */
function tradeSidesView(row: AppHomeCoin, figures: LiveFigures): CoinActivityView["tradeSides"] {
  const { window } = figures.volume;
  const trades = windowTrades(row, figures, window);
  if (trades?.buys === undefined || trades.sells === undefined) return undefined;
  const sides = { buys: trades.buys, sells: trades.sells };
  return { buys: shortQty(sides.buys), sells: shortQty(sides.sells), label: tradeSidesLabel(sides, window) };
}

function recentVolumeView(volume: LiveFigures["recentVolume"], window: HomeTrendingWindow, nowMs: number): CoinActivityView["recentVolume"] {
  // On the 5m window the coin's volume is this figure already.
  if (window === "5m") return undefined;
  // The writer uses whole-minute buckets. A quiet or disconnected feed cannot refresh the observation.
  if (!volume?.usd || Number(volume.usd) < 0 || Math.abs(nowMs - volume.atMs) >= 60_000) return undefined;
  // A complete count of nothing is a reading, not a gap: a quiet five minutes shows $0, never "no reading yet".
  if (Number(volume.usd) === 0) {
    if (!volume.complete) return undefined;
    return { text: "$0", zero: true, label: `No volume from the first full minute in the five-minute window through ${utcTime.format(volume.atMs)} UTC on Blast curves, Cetus and Bluefin` };
  }
  // A partly priced total shows no `+`; the label calls it a priced subtotal.
  const text = usdVolumeText({ usd: volume.usd, usd_complete: volume.complete });
  if (!text) return undefined;
  const amount = readableUsd(volume.usd);
  return {
    text,
    label: `${amount} ${volume.complete ? "volume" : "priced subtotal of the volume, some trades left out,"} from the first full minute in the five-minute window through ${utcTime.format(volume.atMs)} UTC on Blast curves, Cetus and Bluefin`,
  };
}

/** Activity events give the scoped tape count when the physical swap count is unknown. */
export function trackedTrades(row: AppHomeCoin, window: HomeTrendingWindow): number | null {
  // A DEX market's tracked events are not its total: without the read's covered count it stays unknown.
  if (isDexMarket(row)) return null;
  const { events, backers, claimers } = row.activity;
  return row.activity.window === window && events > 0 && backers === 0 && claimers === 0 ? events : null;
}

/**
 * Trades in the window, one count for the card's TX and the List's Trades column: those of a rolled 1m or 5m
 * volume, so the dollars and the count are of the same trades; else the read's total
 * (curve trades plus Cetus and Bluefin swaps), else the live tape while it is fresh, else the read's
 * own buys and sells of a curve (`curve_trades`), else its tracked count. The read is the fallback when
 * the tape lapses after a quiet minute, so the figures hold instead of vanishing. A DEX coin has no such
 * fallback: without its covered count it shows the live pool tape while that is fresh, a live number, then nothing.
 */
export function windowTrades(row: AppHomeCoin, figures: Pick<LiveFigures, "dexTrades" | "dexTradeSides" | "tapeTrades" | "rolledTrades" | "untraded">, window: HomeTrendingWindow): WindowTrades | null {
  const rolled = figures.rolledTrades;
  if (rolled) return { total: rolled.buys + rolled.sells, ...rolled };
  if (figures.dexTrades !== null) {
    const sides = figures.dexTradeSides;
    return { total: figures.dexTrades, ...(sides && { buys: sides.buys, sells: sides.sells }) };
  }
  const tape = figures.tapeTrades;
  if (tape) return { total: tape.buys + tape.sells, buys: tape.buys, sells: tape.sells };
  const tracked = trackedTrades(row, window);
  // Not when a trade came after the read's window, nor with trades under a cent alone: those coins read as quiet.
  const read = tracked !== null && (row.last_trade_ms ?? 0) <= row.activity.to_ms ? row.curve_trades : undefined;
  if (read) return { total: read.buys + read.sells, buys: read.buys, sells: read.sells };
  const total = tracked ?? (figures.untraded && window === "24h" ? 0 : null);
  return total === null ? null : { total };
}

/**
 * Nobody has ever traded this coin: a filling curve with nothing in it, no trade on the read and
 * none seen live. It is a lifetime fact, never "no trades in this window", so a quiet coin never
 * turns back into a `First buy` when its live tape lapses.
 */
export function neverTraded(row: AppHomeCoin, figures: LiveFigures): boolean {
  const lifecycle = row.curve?.lifecycle;
  if (!lifecycle || lifecycle === "migration_ready" || lifecycle === "migrated") return false;
  if (row.last_trade_ms !== null || figures.progressBps !== 0 || (figures.holders ?? 0) > 0) return false;
  if (figures.liveTradeWindow !== null || figures.tapeTrades || (figures.dexTrades ?? 0) > 0) return false;
  return Number(row.volume_usd) === 0 && row.activity.events === 0;
}

/** A coin's trader stats from the read and its live figures: the card, the List columns and their sort. */
export function rowStats(row: AppHomeCoin, figures: LiveFigures): CoinStats {
  const liquidity = poolLiquidityView(row);
  const window = figures.volume.window;
  // A graduated coin's money left its curve for the pool: what the feed last said of the curve is no longer there.
  const onCurve = (row.curve?.lifecycle ?? row.lifecycle) !== "migrated";
  return coinStatsOf(row, {
    window,
    trades: windowTrades(row, figures, window),
    health: onCurve ? figures.health : { ...figures.health, liquidityUsd: null },
    curveUsd: onCurve && row.curve_liquidity ? Number(row.curve_liquidity.usd) : null,
    liquidity: liquidity && { ...liquidity, usd: Number(currentPoolLiquidity(row)?.usd ?? 0) },
  });
}

/** The window's one trade count (`windowTrades`): the read's total, else a curve's live tape or tracked count. */
function tradeCountView(row: AppHomeCoin, figures: LiveFigures): CoinActivityView["trades"] {
  const trades = windowTrades(row, figures, figures.volume.window);
  return trades ? { text: shortQty(trades.total), label: tradeCountLabel(trades.total, figures.volume.window) } : undefined;
}

/** Keep the same scope as the volume. A missing side has no inferred dollar price. */
function previewStats(row: AppHomeCoin, window: HomeTrendingWindow): Pick<CoinActivityView, "flow" | "largest"> {
  const { activity } = row;
  const amount = (items: typeof activity.bought) => items?.length === 1 ? usdText(items[0]!) : null;
  const bought = amount(activity.bought);
  const sold = amount(activity.sold);
  const largest = row.top_holders?.holders.find((holder) => !holder.service)?.share_bps;
  return {
    ...(largest != null && { largest: `${largest / 100}%` }),
    ...(activity.window === window && activity.scope === "pool" && (bought || sold) && {
      flow: { bought, sold },
    }),
  };
}

/**
 * A quiet coin's newest trade as its row writes it. A newer trade the read did not describe keeps its time alone, and a
 * coin whose read knows neither shows nothing. It stands in for a volume, on every row and card, so a coin with any
 * keeps its volume: trades too small for the trade time still add up to one.
 */
function lastTradeView(row: AppHomeCoin, figures: LiveFigures, nowMs: number): CoinActivityView["lastTrade"] {
  if (!figures.quiet || hasVolume(figures.volume)) return undefined;
  const { last_trade: last, last_trade_ms: tapeMs } = row;
  const known = last && last.at_ms >= (tapeMs ?? 0) ? last : undefined;
  const atMs = known?.at_ms ?? tapeMs;
  // Quiet by its own minutes, a DEX coin's tape holds only the trades from before it graduated.
  if (!atMs || (!known && isDexMarket(row))) return undefined;
  const age = known?.side ? ago(atMs, nowMs) : agoText(atMs, nowMs);
  const side = known?.side ?? null;
  const usd = known?.usd ? readableUsd(known.usd) : null;
  const said = side === "buy" ? "a buy" : side === "sell" ? "a sell" : "a trade";
  return { side, usd, age, label: `Last trade: ${said}${usd ? ` of ${usd}` : ""} ${agoText(atMs, nowMs)}` };
}

/** The activity line. A coin nobody has ever traded has only the `First buy` cue: no zero volume, swaps or sides. */
function activityView(row: AppHomeCoin, figures: LiveFigures, nowMs: number, firstBuy: boolean): CoinActivityView {
  if (firstBuy) return { volume: figures.volume, firstBuy: true };
  const lastTrade = lastTradeView(row, figures, nowMs);
  return {
    volume: figures.volume,
    ...(lastTrade && { lastTrade }),
    recentVolume: recentVolumeView(figures.recentVolume, figures.volume.window, nowMs),
    liquidity: poolLiquidityView(row),
    tradeSides: tradeSidesView(row, figures),
    ...previewStats(row, figures.volume.window),
    trades: tradeCountView(row, figures),
  };
}

function linksView(links: AppHomeCoin["links"]): HomeCoinView["links"] {
  return {
    ...(links.x ? { x: links.x } : {}),
    ...(links.website ? { web: links.website } : {}),
    ...(links.telegram ? { telegram: links.telegram } : {}),
  };
}

/** The market cap as shown, or null while there is none to show. */
function shownMarketCap(row: AppHomeCoin, figures: LiveFigures): string | null {
  const cap = marketCapOf(row, figures);
  const shown = cap === null ? null : readableUsdWhole(cap);
  return shown === null || shown === "\u2014" ? null : shown;
}

/** Ours, in dollars: a new curve opens at a few thousand, so a smaller cap over a small pool is only a young coin. */
const THIN_CAP_FROM_USD = 100_000;

/** The real money a seller can reach, zero included: the pool's, else the curve's from the feed, else from the read. Null while unknown. */
export function moneyBehind(row: AppHomeCoin, { health }: LiveFigures): number | null {
  const pool = currentPoolLiquidity(row);
  if (pool) return Number(pool.usd);
  if (isDexMarket(row)) return null;
  // The feed says null once a curve has graduated, before the row's next read does.
  if (health?.liquidityUsd !== undefined) return health.liquidityUsd;
  return row.curve_liquidity ? Number(row.curve_liquidity.usd) : null;
}

/**
 * Why a market cap is marked: it is price times supply, and under `THIN_POOL_USD.high` of real money sets that price, so
 * nobody could sell near it. Undefined while the money is unknown, and for a coin Blast lists by name, whose other pools
 * no read here counts.
 */
function thinCapOf(row: AppHomeCoin, figures: LiveFigures): string | undefined {
  if (coreCoin(row.coin_type) || !(Number(marketCapOf(row, figures)) >= THIN_CAP_FROM_USD)) return undefined;
  const money = moneyBehind(row, figures);
  if (money === null || money >= THIN_POOL_USD.high) return undefined;
  if (money < 1) return "Almost no money is behind this market cap";
  return `Only ${readableUsd(String(Math.floor(money)))} is behind this market cap`;
}

/** The live figures by what a row writes of them, as `writtenCoin` does for a drawn coin. */
function writtenFigures(row: AppHomeCoin, figures: LiveFigures) {
  return {
    ...figures, asOfMs: null, priceAtMs: null, priceUsd: figures.priceUsd && readableUsdPrice(figures.priceUsd),
    marketCapUsd: shownMarketCap(row, figures),
    changeBps: changeText(figures.changeBps),
  };
}

type LiveRow = Readonly<{ row: AppHomeCoin; figures: LiveFigures; quickSell?: QuickSellControl }>;

/** Whether a live update leaves a row as it is drawn now, with the same press. */
export function sameRow<Props extends LiveRow>(before: Props, after: Props): boolean {
  return sameCoin({ ...before, figures: writtenFigures(before.row, before.figures) }, { ...after, figures: writtenFigures(after.row, after.figures) });
}

type WrittenRow = LiveRow & HomeCoinViewContext & Readonly<{ buy: RowBuy | null }>;

/** What a row draws and does, without the data behind it: Home's clock and each new read carry newer times that no row writes. */
function written<Props extends WrittenRow>({ row, figures, nowMs, trail, buy, ...props }: Props) {
  const coin = homeCoinView(row, figures, { column: props.column, hot: props.hot, standout: props.standout, held: props.held, nowMs, trail });
  const priced = buy?.action.coin;
  return {
    ...props, coin: writtenCoin(coin),
    buy: buy && priced && { ...buy, action: { ...buy.action, coin: { ...priced, usd_price: priced.usd_price && readableUsdPrice(priced.usd_price) } } },
  };
}

/** What the viewer has of a coin as its row shows it. `moves`: the list is about the coins' own moves, so the move stays. */
export const ownFigures = ({ worth, gain }: HeldFigures, moves: boolean): HeldFigures => moves ? { worth } : { worth, gain };

/** `sameRow` for a row that draws only its `homeCoinView` and its buy, and hands its data to nothing else. */
export function sameWrittenRow<Props extends WrittenRow>(before: Props, after: Props): boolean {
  return sameRow(before, after) || sameCoin(written(before), written(after));
}

/** A saved coin with a kept price and no market here (SUI): the read names no venue, so it has no cap, volume or trades. */
function hasNoMarket(row: Pick<AppHomeCoin, "venue">): boolean {
  return row.venue === "";
}

/**
 * The move a row shows, a list ranks by and a line draws: only a traded coin's, so no coin rises or falls on its quote
 * coin's move (Jose, 2026-12-30: a quiet page was a wall of red).
 * A shorter pool read cannot disprove the daily comparison. Keep the actual trade verdict
 * separate so a price change never counts as a trade, or supplies another window's move.
 */
export function comparableMove(row: AppHomeCoin, figures: LiveFigures, traded: boolean | null): number | null {
  // A coin priced with no market here moves without a trade we could see.
  if (hasNoMarket(row)) return figures.changeBps;
  if (figures.quiet) return null;
  const dayOnShortRead = figures.changeWindow === "24h" && row.activity.window !== "24h" && isDexMarket(row);
  return traded === true || (traded === null && dayOnShortRead) ? figures.changeBps : null;
}

/** The move and why it is missing. */
function changeFields(row: AppHomeCoin, figures: LiveFigures, nowMs: number, traded: boolean | null, change: HomeCoinView["change"]): Pick<HomeCoinView, "change" | "changeMissing" | "changePeriod" | "young"> {
  const window = figures.changeWindow;
  const period = shorterPeriod(row, window, nowMs);
  return {
    change: change && period ? { ...change, period } : change,
    changeMissing: traded === false ? "no-trades" : "no-baseline",
    changePeriod: change ? movePeriod(row, window, nowMs) : SPOKEN_WINDOW[window],
    young: isNewInWindow(row.launched_ms, nowMs, window),
  };
}

/** The bold figures compare the coins, and the viewer's own are not the coin's. */
const heldView = (held: HeldFigures | undefined, standout: Standouts | undefined) =>
  held ? { held, standout: standout && { ...standout, marketCap: false, change: false } } : { standout };

export function homeCoinView(row: AppHomeCoin, figures: LiveFigures, { column, hot, nowMs, tick, trail, standout, held }: HomeCoinViewContext): HomeCoinView {
  const presale = column === "graduated" ? null : saleRaise(row, nowMs);
  // A sale's progress is its fill (the read's `progress_bps`), a curve's its bonding.
  const progress = (row.curve || presale) && column !== "graduated" ? figures.progressBps : null;
  const firstBuy = neverTraded(row, figures);
  const creator = creatorView(row.creator, row.made_for);
  const window = figures.changeWindow;
  const traded = firstBuy ? false : windowHasTrades(row, figures, window, nowMs);
  const move = comparableMove(row, figures, traded);
  const change = changeView(move);
  const stats = rowStats(row, figures);
  const thinCap = thinCapOf(row, figures);
  return {
    key: homeCoinKey(row),
    href: homeCoinHref(row) ?? coinPagePath(row.coin_type),
    symbol: row.symbol,
    name: row.name,
    address: row.coin_type,
    logo: coinBrand(row.coin_type)?.src ?? row.icon_url,
    kind: KIND[column],
    progress: progress === null ? null : Math.max(0, Math.min(100, progress / 100)),
    priceUsd: figures.priceUsd,
    marketCap: shownMarketCap(row, figures),
    ...(hasNoMarket(row) && { soloPrice: figures.priceUsd ? readableUsdPrice(figures.priceUsd) : null }),
    ...(thinCap && { thinCap }),
    holders: figures.holders,
    ...(figures.holderChange && nowMs < figures.holderChange.expiresAtMs && { holderChange: figures.holderChange }),
    ...changeFields(row, figures, nowMs, traded, change),
    age: row.launched_ms === null ? null : ago(row.launched_ms, nowMs),
    links: linksView(row.links),
    hot,
    ...coinMarks(row.coin_type, row.verified_team),
    ...(row.post_quantum ? { postQuantum: row.post_quantum } : {}),
    ...(presale ? { presale } : {}),
    // Commits are not trades: a sale has no volume or trade count until its pool opens.
    activity: presale ? undefined : activityView(row, figures, nowMs, firstBuy),
    stats,
    ...(creator ? { creator } : {}),
    ...heldView(held, standout),
    ...sparkView(coinSpark(row, figures, trail, nowMs, move), window, change?.bps ?? null),
    ...(tick === undefined ? {} : { tick }),
  };
}

/**
 * A presale raising now as its row shows it: what it raised and its target, compact in the raise
 * coin ("$7.3K" of "$10K" for USDC, "1.2K SUI" for SUI; short of its target it never reads as there),
 * its backers and its clock. Null for any other coin, and for a sale once it migrated (then it is a coin).
 */
export function saleRaise(row: Pick<AppHomeCoin, "presale_id" | "lifecycle" | "sale" | "quote" | "allowlisted">, nowMs: number): SaleRaise | null {
  if (row.presale_id === null || row.lifecycle === "migrated" || !row.sale) return null;
  const { raised, target } = raiseFigures(row);
  if (raised === null || target === null) return null;
  // The amount and its coin stay on one line.
  const joined = (figure: string) => figure.replace(" ", "\u00a0");
  return {
    raised: joined(raised), target: joined(target), backers: row.sale.participants, clock: saleClock(row.lifecycle, row.sale, nowMs),
    ...(row.allowlisted === undefined ? {} : { allowlisted: row.allowlisted }),
  };
}

/** Where a presale is in time, in the place of a coin's age: "Upcoming", "Opens in 3h", "6h left", "Funded", "Ended". */
function saleClock(lifecycle: string, sale: NonNullable<AppHomeCoin["sale"]>, nowMs: number): string {
  // One unit, rounded down: a sale never reads as open for longer than it is.
  const until = (ms: number) => (ms - nowMs < 60_000 ? "<1m" : timeUntil(ms, nowMs).split(" ")[0]);
  if (lifecycle === "funded") return "Funded";
  if (lifecycle === "cancelled") return "Cancelled";
  // Not scheduled yet: its creator still has to open it.
  if (lifecycle === "pending" && sale.start_ms <= nowMs) return "Upcoming";
  if (sale.start_ms > nowMs) return `Opens in ${until(sale.start_ms)}`;
  if (sale.end_ms > nowMs) return `${until(sale.end_ms)} left`;
  return BigInt(sale.raised) >= BigInt(sale.raise_target) ? "Funded" : "Ended";
}

/**
 * The rank frame's lane: Graduated is the coin that trades on a real pool, which is one question
 * with the figures above and so one rule (`isDexMarket`). The frame carries no curve, and the two
 * fields it does carry each lie alone, which that rule is built around.
 *
 * Everything else files as `"new"`. The frame holds no progress to tell a filling curve from a full
 * one, so it never says `"graduating"` — a curve lifecycle that never reaches this field anyway
 * (`home-schemas.ts`).
 */
export function rankedHomeColumn(row: CompactCoin): AppHomeColumn {
  return isDexMarket(row) ? "graduated" : "new";
}

/** The rank frame has no price, holder count or trade route. Keep those fields unknown until the full read. */
export function rankedHomeCoinView(row: RankedTrendingCoin, nowMs: number): HomeCoinView {
  const { window } = row;
  const trades = row.metrics.trades;
  const sides = row.metrics.trade_sides;
  return {
    key: homeCoinKey(row),
    href: homeCoinHref({ ...row, launch_id: null }) ?? coinPagePath(row.coin_type),
    symbol: row.symbol,
    name: row.name,
    address: row.coin_type,
    logo: coinBrand(row.coin_type)?.src ?? row.icon_url,
    kind: KIND[rankedHomeColumn(row)],
    progress: null,
    priceUsd: null,
    marketCap: null,
    holders: null,
    change: null,
    changeMissing: "no-baseline",
    changePeriod: SPOKEN_WINDOW[window],
    age: null,
    young: false,
    links: {},
    hot: false,
    ...coinMarks(row.coin_type),
    activity: {
      volume: rankVolume(row.metrics, window),
      recentVolume: recentVolumeView(recentVolumeOf(row.metrics.volume_5m), window, nowMs),
      trades: trades === null ? undefined : { text: shortQty(trades), label: tradeCountLabel(trades, window) },
      tradeSides: sides && {
        buys: shortQty(sides.buys),
        sells: shortQty(sides.sells),
        label: tradeSidesLabel(sides, window),
      },
    },
    stats: coinStatsOf({}, { window, trades: trades === null ? null : { total: trades, ...(sides && { buys: sides.buys, sells: sides.sells }) } }),
    statsPending: true,
  };
}

/** The lane's Filters sheet groups this Home can apply honestly, in the board's order. */
export function phoneFilterGroups(column: AppHomeColumn) {
  const keys = new Set(PHONE_FILTER_KEYS[column]);
  return LANE_FILTERS[column].groups.filter((group) => keys.has(group.key));
}

export function choiceOn(column: AppHomeColumn, choice: LaneChoice): boolean {
  return PHONE_FILTER_KEYS[column].some((key) => (choice.rows[key] ?? ANY) !== ANY) || choice.known;
}
