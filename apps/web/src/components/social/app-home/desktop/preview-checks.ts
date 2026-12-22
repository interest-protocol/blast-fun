import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { LiveFigures } from "../app-home-model.ts";
import type { TraderHealth } from "../trader-stats.ts";
import type { HeldTraderStats } from "../../coin-home/market-refresh.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { checkStatsOf, devCheck, fewHoldersStat, holderReadOf, largestStat, newestHolders, noTradesStat, poolStat, type CheckSource } from "../../bonding/coin-checks.ts";
import type { CheckStats } from "../../bonding/coin-risk.ts";
import type { CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { currentPoolLiquidity, isDexMarket } from "../home-coin-view.ts";

export type Preview = Readonly<{
  coin: DesktopCoin;
  row: Pick<AppHomeCoin, "launch_id" | "creator" | "top_holders" | "curve" | "venue" | "lifecycle" | "presale_id"
    | "activity" | "dex_swaps" | "last_trade_ms" | "launched_ms" | "opened_ms" | "pool_liquidity" | "pool_key"
    | "holders" | "holders_as_of_ms" | "holder_observation" | "holder_baseline_5m"> & HeldTraderStats;
  health?: TraderHealth;
  /** The row's live holder count and proof of a trade, each with its own date. */
  live?: Pick<LiveFigures, "holders" | "holdersAtMs" | "holdersCheckpoint" | "tradedSinceMs" | "healthAtMs">;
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

/** The share measured last. Too close to tell, the higher one stands: the preview never says a coin is safer than either. */
function newestShare(own: DatedShare, read: DatedShare): CoinStat | undefined {
  if (!own.stat || own.stat.none) return read.stat ?? own.stat;
  if (!read.stat || read.stat.none) return own.stat;
  if (read.atMs > own.atMs + READ_REUSE_MS) return read.stat;
  if (own.atMs > read.atMs + READ_REUSE_MS) return own.stat;
  return read.stat.value > own.stat.value ? read.stat : own.stat;
}

/** When a read measured its Top 10 and Dev: at its own clock, or at that of the read it still holds them from. */
function sharesAtMs(read: Pick<Detail, "activity"> & HeldTraderStats): number {
  return read.traderStatsAsOfMs ?? read.activity.to_ms;
}

/** When the row's share was measured: by the live frame, unless the figure is its read's. */
function rowShareAtMs({ row, live }: Preview, fromRead: true | undefined): number {
  return (fromRead ? undefined : live?.healthAtMs) ?? sharesAtMs(row);
}

/**
 * The dev as last measured. Only a live frame says how much of its buy the dev sold, so the row's stands
 * beside a later read of the same holding and the same sale (the coin page's rule, `devTradesOf`).
 */
function newestDev(preview: Preview, detail: Detail | undefined, read: CheckStats["dev"]): CheckStats["dev"] {
  const { health } = preview;
  if (!health || (health.old && !health.fromRead?.dev) || (health.devBps == null && !health.devSold)) return read;
  const measured = detail?.trader_stats?.dev;
  const same = measured?.bps === health.devBps && measured?.sold === health.devSold;
  const own = devCheck(health);
  if (same || !detail) return own;
  return newestShare({ stat: own, atMs: rowShareAtMs(preview, health.fromRead?.dev) }, { stat: read, atMs: sharesAtMs(detail) });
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
  const { coin, row, health, live } = preview;
  const dev = row.creator ?? undefined;
  const read: CheckStats = detail ? checkStatsOf({ coin: detail, dev, streamed: null, latest: null, liquidityUsd: null }) : {};
  // Each figure comes from whichever read or frame measured it last. No frame carries the holder list.
  const rowTop10 = { stat: currentShare(coin.stats?.top10), atMs: rowShareAtMs(preview, health?.fromRead?.top10) };
  const top10 = detail ? newestShare(rowTop10, { stat: currentShare(read.top10), atMs: sharesAtMs(detail) }) : rowTop10.stat;
  const developer = newestDev(preview, detail, read.dev);
  const rowLargest = { stat: largestStat(row.top_holders, top10?.excludesServices, dev), atMs: row.activity.to_ms };
  return {
    top10,
    largest: detail ? newestShare(rowLargest, { stat: read.largest, atMs: detail.activity.to_ms }) : rowLargest.stat,
    dev: developer,
    ...(developer?.sold && developer.sellPercent === undefined && { saleUnmeasured: true }),
    snipers: currentShare(coin.stats?.snipers),
    holders: fewHoldersStat(previewHolders(preview, detail)),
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
