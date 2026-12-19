import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { shareText, type CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinStatsOf, top25Stat, traderHealthOf, type TraderHealth } from "#web/components/social/app-home/trader-stats.ts";
import { readableUsd } from "#web/lib/market-format.ts";

import type { CheckStats } from "./coin-risk.ts";

/**
 * The shares the coin's live frame answers, as `TraderHealth` keys, and only the ones it answered.
 *
 * The frame's `health` block is laid over the polled read's figures rather than passed to
 * `traderHealthOf` as a lane stat, because that function takes Home's `LiveStat` and a coin page's
 * frame is not one. Only the answered fields are laid over: the relay sends `null` for a figure it
 * does not have, and `null` is not zero -- it must never overwrite a share the read did answer.
 *
 * Where both have a share the frame wins, because the frame is already the newer of the two
 * wherever it is non-null (`statsAfterRead` drops a frame older than the read before this sees it).
 *
 * `curveBps` is not here. Every share in the block is measured against a live supply the bonding
 * curve is part of, so on a coin still filling, the curve's own share sits in every denominator and
 * the ten largest wallets read low whatever they hold. That is a caveat the Checks panel should
 * carry and does not yet; it is decoded and unused rather than undecoded and unknown.
 */
export function frameHealth(stats: LiveCoinStats | null, read: TraderHealth = {}): TraderHealth {
  const health = stats?.health;
  if (!health) return read;
  const fallback = { ...read };
  if (health.top10Bps !== null) {
    delete fallback.top10Missing;
    delete fallback.top10OutsideCoverage;
  }
  if (health.devBps !== null || health.devSold !== null) delete fallback.noDev;
  return {
    ...fallback,
    ...(health.devSold !== null && { devSold: health.devSold }),
    ...(health.devBps !== null && { devBps: health.devBps }),
    ...(health.top10Bps !== null && { top10Bps: health.top10Bps }),
    ...(health.top25Bps !== null && { top25Bps: health.top25Bps }),
    ...(health.sniperBps !== null && { sniperBps: health.sniperBps }),
    ...(health.insiderBps !== null && { insiderBps: health.insiderBps }),
    ...(health.bundledBps !== null && { bundledBps: health.bundledBps }),
  };
}

/**
 * The shares no read answers, from the coin's newest frame whatever its age. `statsAfterRead` withholds
 * a frame once a read catches up with it, which is right for a share the read also has; these would
 * vanish with nothing to take their place, and could lower the risk level with them. A trade or a
 * holder change sends the next frame, so the last one stands until then.
 */
function frameOnlyShares(latest: LiveCoinStats | null): TraderHealth {
  const { sniperBps = null, insiderBps = null, bundledBps = null } = latest?.health ?? {};
  return {
    ...(sniperBps !== null && { sniperBps }),
    ...(insiderBps !== null && { insiderBps }),
    ...(bundledBps !== null && { bundledBps }),
  };
}

/**
 * What the Checks card is drawn from, whichever coin page holds it: Home's row for the coin (its
 * `trader_stats` and `top_holders`), the coin's live frame once it is newer than that row
 * (`statsAfterRead`), its newest frame whatever its age (`frameOnlyShares`), and the pool's liquidity in dollars. A bonding coin and a graduated sale read
 * these differently, so each page builds its own source; the card is the same.
 */
export type CheckSource = Readonly<{
  coin: HomeCoin;
  streamed: LiveCoinStats | null;
  latest: LiveCoinStats | null;
  liquidityUsd: string | null;
}>;

/**
 * The largest holder's share, from the row's `top_holders` (ranked by balance, so the first is the
 * largest). A holder is a wallet, or an account that shares its wallets with all of them summed,
 * which is why the row says holder and not wallet.
 * No holder rows is no holder data: the row says so and is never drawn as 0%.
 *
 * `excludesServices` is the read's `top10_excludes_services`: Largest follows Top 10's rule, so the
 * two never disagree. With it, a wallet blast-infra lists as a service (a burn address, Blast's own,
 * a router) is skipped, and the figure says so (`excludesServices`, its label through `checkLabel`).
 * Without it, tagged holders still count, as they do in Top 10.
 */
export function largestStat(holders: HomeCoin["top_holders"], excludesServices = false): CoinStat {
  const ranked = excludesServices ? holders.holders.filter((holder) => !holder.service) : holders.holders;
  const share = ranked[0]?.share_bps;
  if (share == null) return { text: "", value: 0, none: true, say: noLargest(holders.holders.length, ranked.length) };
  const rule = excludesServices ? { excludesServices: true as const } : {};
  const who = excludesServices ? "The largest holder outside service wallets" : "The largest holder";
  if (share === 0) return { text: "0%", value: 0, zero: true, say: `${who} owns less than 0.01%`, ...rule };
  const text = shareText(share) ?? "";
  return { text, value: share, say: `${who} owns ${text}`, ...rule };
}

/** Why Largest has no figure: no holder data, or only service wallets among the largest. */
function noLargest(listed: number, counted: number): string {
  return listed > 0 && counted === 0 ? "Only service wallets among the largest holders" : "No holder data for this coin yet";
}

/** Top 10 or Dev has neither a figure nor a reason for none: the row came without its trader stats. */
function unread(health: TraderHealth): boolean {
  if (health.inSale) return false;
  const top10 = health.top10Bps != null || health.top10Missing || health.top10OutsideCoverage;
  const dev = health.devBps != null || health.devSold != null || health.noDev;
  return !top10 || !dev;
}

/**
 * The card's figures through Home's own builders, so a share reads the same here as on the board:
 * the row's trader stats with the frame laid over (`frameHealth`), the pool's liquidity, and the
 * largest holder. With no holder rows, Top 10 is unavailable rather than a measured 0%.
 */
export function checkStatsOf({ coin, streamed, latest, liquidityUsd }: CheckSource): CheckStats {
  const read = frameHealth(streamed, { ...traderHealthOf(undefined, "24h", undefined, false, coin), ...frameOnlyShares(latest) });
  // A frame that measured a share has holder data even when the row's list came back empty.
  const unheld = coin.top_holders.holders.length === 0 && !read.top10OutsideCoverage && !((read.top10Bps ?? 0) > 0);
  const health = unheld ? { ...read, top10Bps: null, top10Missing: true as const } : read;
  const usd = Number(liquidityUsd);
  const liquidity = liquidityUsd !== null && Number.isFinite(usd) ? { text: readableUsd(liquidityUsd), label: "Pool liquidity", usd } : undefined;
  // No `pro_traders`: that count rides on Home's lane row, not on a coin read, so Pros draws nothing.
  return {
    ...coinStatsOf({ pro_traders: undefined }, { window: "24h", health, liquidity }),
    largest: largestStat(coin.top_holders, coin.trader_stats?.top10_excludes_services === true),
    top25: top25Stat(health),
    ...(unread(health) && { unread: true as const }),
  };
}
