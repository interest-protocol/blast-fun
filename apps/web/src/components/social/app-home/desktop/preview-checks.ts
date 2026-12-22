import { isMigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { TraderHealth } from "../trader-stats.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { checkStatsOf, devCheck, fewHoldersStat, largestStat, noTradesStat, poolStat, withLastTrade, type CheckSource } from "../../bonding/coin-checks.ts";
import type { CheckStats } from "../../bonding/coin-risk.ts";
import { currentPoolLiquidity, isDexMarket } from "../home-coin-view.ts";

export type Preview = Readonly<{
  coin: DesktopCoin;
  row: Pick<AppHomeCoin, "launch_id" | "creator" | "top_holders" | "curve" | "venue" | "lifecycle" | "presale_id"
    | "holders" | "activity" | "dex_swaps" | "last_trade_ms" | "launched_ms" | "opened_ms" | "pool_liquidity" | "pool_key" | "holders_as_of_ms">;
  health?: TraderHealth;
  /** When the row's holder count was counted (`LiveFigures`). */
  holdersAtMs?: number;
  /** Home saw a trade in the last 24 hours, live or read. */
  traded?: boolean;
}>;

type Detail = CheckSource["coin"];

/** The newer of the row's live holder count and the coin's own read. */
function newestHolders({ coin, row, holdersAtMs }: Preview, detail: Detail | undefined): number | null {
  const shown = coin.holders ?? row.holders;
  if (detail?.holders == null) return shown;
  return shown === null || (detail.holders_as_of_ms ?? 0) > (holdersAtMs ?? row.holders_as_of_ms ?? 0) ? detail.holders : shown;
}

/** The pool's dollars from the row, else from the coin's own read of the same pool. */
function poolUsd(row: Preview["row"], detail: Detail | undefined): string | undefined {
  const own = currentPoolLiquidity(row);
  if (own) return own.usd;
  const pool = row.pool_key ?? detail?.pool_key;
  const read = detail?.pool_liquidity;
  return pool == null || read?.pool_key === pool ? read?.usd : undefined;
}

/** The list's "Dev sold" sorting value is not a share. Grade only the measured holding and sales. */
export function previewChecks(preview: Preview, detail?: Detail): CheckStats {
  const { coin, row, health, traded } = preview;
  const dev = row.creator ?? undefined;
  const read: CheckStats = detail ? checkStatsOf({ coin: detail, dev, streamed: null, latest: null, liquidityUsd: null }) : {};
  const top10 = currentShare(coin.stats?.top10) ?? read.top10;
  const developer = health && (!health.old || health.fromRead?.dev) && (health.devBps != null || health.devSold)
    ? devCheck(health) : read.dev;
  return {
    top10,
    largest: read.largest ?? largestStat(row.top_holders, top10?.excludesServices, dev),
    dev: developer,
    ...(developer?.sold && developer.sellPercent === undefined && { saleUnmeasured: true }),
    snipers: currentShare(coin.stats?.snipers),
    holders: fewHoldersStat(newestHolders(preview, detail)),
    trades: traded ? undefined : noTradesStat(row, ...(detail ? [withLastTrade(detail)] : [])),
    liq: poolStat(poolUsd(row, detail)),
  };
}

/**
 * A lane's row for a graduated coin carries neither its pool's swaps nor its liquidity: the coin's own
 * read does, for the venues it covers.
 */
export function missesPool(row: Preview["row"]): boolean {
  return isMigratorVenue(row.venue) && isDexMarket(row) && (!row.dex_swaps || !currentPoolLiquidity(row));
}

export function currentShare(stat: CheckStats["top10"]) {
  return stat?.old || stat?.none ? undefined : stat;
}
