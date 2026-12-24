import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { LiveFigures } from "../app-home-model.ts";
import { coinStatsOf, traderHealthOf, type ReadTraderStats, type TraderHealth } from "../trader-stats.ts";
import type { HeldTraderStats } from "../../coin-home/market-refresh.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { checkStatsOf, devCheck, fewHoldersStat, holderReadOf, inFirstDay, isDev, largestStat, newestHolders, noTradesStat, poolStat, type CheckDev, type CheckSource } from "../../bonding/coin-checks.ts";
import { soldUnmeasured, worseShare, type CheckStats, type ShareKey } from "../../bonding/coin-risk.ts";
import type { CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { currentPoolLiquidity, isDexMarket } from "../home-coin-view.ts";

export type Preview = Readonly<{
  coin: DesktopCoin;
  row: Pick<AppHomeCoin, "launch_id" | "creator" | "top_holders" | "curve" | "venue" | "lifecycle" | "presale_id"
    | "activity" | "dex_swaps" | "last_trade_ms" | "launched_ms" | "opened_ms" | "pool_liquidity" | "pool_key"
    | "holders" | "holders_as_of_ms" | "holder_observation" | "holder_baseline_5m"> & ReadTraderStats;
  health?: TraderHealth;
  /** The row's live holder count and proof of a trade, each with its own date. */
  live?: Pick<LiveFigures, "holders" | "holdersAtMs" | "holdersCheckpoint" | "tradedSinceMs">;
}>;

/** The coin's own read, as the coin page asks for it. */
export type Detail = CheckSource["coin"] & HeldTraderStats;

/** The newest holder count on hand; a live frame that could not count leaves the row's own, with the row's own date. */
export function previewHolders({ row, live }: Pick<Preview, "row" | "live">, detail?: Detail): number | null {
  return newestHolders(
    { holders: live?.holders ?? null, checkpoint: live?.holdersCheckpoint, atMs: live?.holdersAtMs },
    holderReadOf(row),
    detail && holderReadOf(detail),
  );
}

/**
 * Ours: how much older than its clock a read's shares can be. The server reuses a holder health read for up to 30 s
 * (`HOLDER_HEALTH_HOLD_MS`) and a page's base for 10 s, and says neither.
 */
const READ_REUSE_MS = 30_000;

type DatedShare = Readonly<{ stat: CoinStat | undefined; atMs: number }>;

/** Of two reads, the share measured last, or the one that warns more when their dates cannot tell. */
function newestShare(key: ShareKey, own: DatedShare, read: DatedShare | undefined): CoinStat | undefined {
  if (!own.stat || own.stat.none) return read?.stat ?? own.stat;
  if (!read?.stat || read.stat.none) return own.stat;
  if (read.atMs > own.atMs + READ_REUSE_MS) return read.stat;
  if (own.atMs > read.atMs + READ_REUSE_MS) return own.stat;
  return worseShare(key, own.stat, read.stat);
}

/** When a read measured its Top 10 and Dev: at its own clock, or at that of the read it still holds them from. */
function sharesAtMs(read: Pick<Detail, "activity"> & HeldTraderStats): number {
  return read.traderStatsAsOfMs ?? read.activity.to_ms;
}

/** The shares the row's own read measured, under the live frame the row draws over them. */
function rowReadShares(row: Preview["row"]): Pick<CheckStats, "top10" | "dev"> {
  const health = traderHealthOf(undefined, "24h", undefined, false, row);
  return { top10: currentShare(coinStatsOf({ pro_traders: undefined }, { window: "24h", health }).top10), dev: devCheck(health) };
}

/**
 * Top 10 or Dev from every reading on hand. A live frame never says when it measured its shares, so between
 * it and the reads the one that warns more stands: the preview never says a coin is safer than either. The
 * next frame, or the row's next read, settles it. A figure the row does not draw has only the coin's own read.
 */
function previewShare(key: "top10" | "dev", preview: Preview, drawn: CoinStat | undefined, read: DatedShare | undefined): CoinStat | undefined {
  if (!drawn) return read?.stat;
  const { row, health } = preview;
  const atMs = sharesAtMs(row);
  if (health?.fromRead?.[key]) return newestShare(key, { stat: drawn, atMs }, read);
  const measured = newestShare(key, { stat: rowReadShares(row)[key], atMs }, read);
  return measured && !measured.none ? worseShare(key, drawn, measured) : drawn;
}

/** The dev as the row knows it; nothing when no frame or read placed it, or the feed stopped. */
function drawnDev(health: TraderHealth | undefined): CoinStat | undefined {
  if (!health || (health.old && !health.fromRead?.dev) || (health.devBps == null && !health.devSold)) return undefined;
  return devCheck(health);
}

/**
 * Whom Largest holder leaves out. Home names the launcher, and the Dev row grades today's dev: they are one wallet
 * while the launcher's listed share is no more than that read's Dev figure. When they are two wallets after all, the
 * dev is listed too, with at least as much, so Largest never reads lower. A launcher that passed the coin on and
 * holds more than the dev stays in, as on the coin page.
 */
function devOf(read: Pick<Detail, "top_holders" | "trader_stats">, launcher: CheckDev | undefined): CheckDev | undefined {
  const held = read.top_holders.holders.find((holder) => isDev(holder, launcher))?.share_bps;
  if (held == null) return launcher;
  const dev = read.trader_stats?.dev?.bps;
  return dev != null && held <= dev ? launcher : undefined;
}

/** The pool's dollars from whichever read saw the pool last, the row or the coin's own read of the same pool. */
function poolUsd(row: Preview["row"], detail: Detail | undefined): string | undefined {
  const own = currentPoolLiquidity(row);
  const pool = row.pool_key ?? detail?.pool_key;
  const read = detail?.pool_liquidity;
  if (!read || (pool != null && read.pool_key !== pool)) return own?.usd;
  return own && own.reserves_as_of_ms >= read.reserves_as_of_ms ? own.usd : read.usd;
}

/** The list's "Dev sold" sorting value is not a share. Grade only the measured holding and sales. */
export function previewChecks(preview: Preview, detail?: Detail): CheckStats {
  const { coin, row, live } = preview;
  const launcher = row.creator ?? undefined;
  const read: CheckStats = detail ? checkStatsOf({ coin: detail, dev: devOf(detail, launcher), streamed: null, latest: null, liquidityUsd: null }) : {};
  const dated = (stat: CoinStat | undefined) => detail && { stat, atMs: sharesAtMs(detail) };
  const top10 = previewShare("top10", preview, currentShare(coin.stats?.top10), dated(currentShare(read.top10)));
  const developer = previewShare("dev", preview, drawnDev(preview.health), dated(read.dev));
  // No frame carries the holder list, so the row's is always its read's.
  const rowLargest = { stat: largestStat(row.top_holders, top10?.excludesServices, devOf(row, launcher)), atMs: row.activity.to_ms };
  return {
    top10,
    largest: newestShare("largest", rowLargest, detail && { stat: read.largest, atMs: detail.activity.to_ms }),
    dev: developer,
    // No live frame carries the launcher once it is not the dev, so its figures are always the coin's own read's.
    launcher: read.launcher,
    ...([developer, read.launcher].some(soldUnmeasured) && { saleUnmeasured: true }),
    snipers: currentShare(coin.stats?.snipers),
    holders: fewHoldersStat(previewHolders(preview, detail), inFirstDay(detail ? [row, detail] : [row], live?.holdersAtMs)),
    trades: noTradesStat(detail ? [row, detail] : [row], live?.tradedSinceMs),
    liq: poolStat(poolUsd(row, detail)),
  };
}

/**
 * A lane's row for a graduated coin carries neither its pool's swaps nor its liquidity: the coin's own
 * read does, for the venues it covers. A coin that just graduated still names its curve as the venue.
 */
export function missesPool(row: Preview["row"]): boolean {
  const covered = isMigratorVenue(row.venue) || row.venue === "blast_curve";
  return covered && isDexMarket(row) && (!row.dex_swaps || !currentPoolLiquidity(row));
}

/** The coin's own read is from before it graduated, so it cannot speak for the new pool. */
export function beforeGraduation(row: Preview["row"], detail: Detail): boolean {
  return isDexMarket(row) && !isDexMarket(detail);
}

export function currentShare(stat: CheckStats["top10"]) {
  return stat?.old || stat?.none ? undefined : stat;
}
