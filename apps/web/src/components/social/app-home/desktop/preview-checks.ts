import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { TraderHealth } from "../trader-stats.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { checkStatsOf, devCheck, largestStat, type CheckSource } from "../../bonding/coin-checks.ts";
import type { CheckStats } from "../../bonding/coin-risk.ts";

export type Preview = Readonly<{
  coin: DesktopCoin;
  row: Pick<AppHomeCoin, "launch_id" | "creator" | "top_holders" | "curve" | "venue" | "lifecycle" | "presale_id">;
  health?: TraderHealth;
}>;

/** The list's "Dev sold" sorting value is not a share. Grade only the measured holding and sales. */
export function previewChecks({ coin, row, health }: Preview, detail?: CheckSource["coin"]): CheckStats {
  const dev = row.creator ?? undefined;
  const read: CheckStats = detail ? checkStatsOf({ coin: detail, dev, streamed: null, latest: null, liquidityUsd: null }) : {};
  const top10 = currentShare(coin.stats?.top10) ?? read.top10;
  const developer = health && (!health.old || health.fromRead?.dev) && (health.devBps != null || health.devSold)
    ? devCheck(health) : read.dev;
  return {
    top10,
    largest: read.largest ?? largestStat(row.top_holders, top10?.excludesServices, dev),
    dev: developer,
    ...(developer?.sold && developer.sellPercent === undefined && { unread: true }),
    snipers: currentShare(coin.stats?.snipers),
  };
}

export function currentShare(stat: CheckStats["top10"]) {
  return stat?.old || stat?.none ? undefined : stat;
}
