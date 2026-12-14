import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { TraderHealth } from "#web/components/social/app-home/trader-stats.ts";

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
    ...(health.sniperBps !== null && { sniperBps: health.sniperBps }),
    ...(health.insiderBps !== null && { insiderBps: health.insiderBps }),
    ...(health.bundledBps !== null && { bundledBps: health.bundledBps }),
  };
}
