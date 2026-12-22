import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { LiveFigures } from "../app-home-model.ts";
import type { TraderHealth } from "../trader-stats.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { checkStatsOf, countedAfter, devCheck, fewHoldersStat, holderReadOf, largestStat, newestHolders, noTradesStat, poolStat, type CheckSource } from "../../bonding/coin-checks.ts";
import type { CheckStats } from "../../bonding/coin-risk.ts";
import { currentPoolLiquidity, isDexMarket } from "../home-coin-view.ts";

export type Preview = Readonly<{
  coin: DesktopCoin;
  row: Pick<AppHomeCoin, "launch_id" | "creator" | "top_holders" | "curve" | "venue" | "lifecycle" | "presale_id"
    | "activity" | "dex_swaps" | "last_trade_ms" | "launched_ms" | "opened_ms" | "pool_liquidity" | "pool_key"
    | "holders" | "holders_as_of_ms" | "holder_observation" | "holder_baseline_5m">;
  health?: TraderHealth;
  /** The row's live holder count and proof of a trade, each with its own date. */
  live?: Pick<LiveFigures, "holders" | "holdersAtMs" | "holdersCheckpoint" | "tradedSinceMs">;
}>;

type Detail = CheckSource["coin"];

/** The newest holder count on hand; a live frame that could not count leaves the row's own, with the row's own date. */
export function previewHolders({ row, live }: Pick<Preview, "row" | "live">, detail?: Detail): number | null {
  return newestHolders(
    { holders: live?.holders ?? null, checkpoint: live?.holdersCheckpoint, atMs: live?.holdersAtMs },
    holderReadOf(row),
    detail && holderReadOf(detail),
  );
}

/** The row's holder list is newer than the coin's own read, which may have waited in the cache. */
function rowListsLater(row: Preview["row"], detail: Detail): boolean {
  return row.top_holders.holders.length > 0 && countedAfter(holderReadOf(row), holderReadOf(detail));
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
  const top10 = currentShare(coin.stats?.top10) ?? read.top10;
  const developer = health && (!health.old || health.fromRead?.dev) && (health.devBps != null || health.devSold)
    ? devCheck(health) : read.dev;
  return {
    top10,
    largest: detail && !rowListsLater(row, detail) ? read.largest : largestStat(row.top_holders, top10?.excludesServices, dev),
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
