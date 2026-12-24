import { useEffect, useEffectEvent, useRef, useState } from "react";
import { launchProgressBps, parseLaunchSummary } from "@blast/core/modules/launchpad-contract/discovery.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { readV1 } from "@blast/core/modules/launchpad-contract/v1.ts";
import { curveAtCheckpoint } from "#web/components/launchpad/curve-checkpoint.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

async function recoverCurve(launchId: string, coin: string, expected: ExpectedDeployment, at: number) {
  const read = await readV1("market", `/v1/pools/blast_curve/${launchId}`,
    body => parseLaunchSummary((body as { pool?: unknown } | null)?.pool),
    curveAtCheckpoint(browserMarketDependencies(expected), at, launchId, "figures"));
  if (read.status !== "fresh" || read.data.kind !== "answer") return null;
  const checkpoint = read.provenance.checkpoint;
  const launch = read.data.value;
  if (checkpoint === null || checkpoint < at || launch.launchId !== launchId || coinKey(launch.coinType) !== coinKey(coin)) return null;
  return { checkpoint, lifecycle: launch.lifecycle, economics: launch.economics, progress: Number(launchProgressBps(launch)) / 100 };
}

/**
 * The market card is keyed by launch, pool and deployment. A tape replay can fill the list without
 * carrying reserves. Recover those from the public pool only, sharing Activity's checkpoint read.
 * A full trade summary arriving during the grace period cancels the read.
 */
export function useCurveRecovery({ launchId, coin, expected, checkpoint, tick, progress, gap, stats, enabled }: Readonly<{
  launchId: string; coin: string | null; expected: ExpectedDeployment | null;
  checkpoint: number | null; tick: number | undefined; progress: number | null;
  gap: number; stats: LiveCoinStats | null; enabled: boolean;
}>) {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof recoverCurve>>>(null);
  const nextRead = useRef(0);
  const repair = snapshot && snapshot.checkpoint > (checkpoint ?? 0) && snapshot.checkpoint >= (tick ?? 0) ? snapshot : null;
  // A changed percentage signals a gap but cannot supply the reserve or amount left.
  const changed = stats?.progressBps != null && stats.progressBps / 100 !== (repair?.progress ?? progress);
  const wanted = Math.max(gap, changed ? stats.checkpoint : 0);
  const target = useEffectEvent(() => wanted);
  const pending = enabled && wanted > (repair?.checkpoint ?? checkpoint ?? 0) && wanted >= (tick ?? 0);
  const network = expected?.network;
  const deployment = expected?.deployment;
  useEffect(() => {
    if (!pending || !coin || !network || !deployment) return;
    return scheduleRecovery(nextRead, () => target(),
      at => recoverCurve(launchId, coin, { network, deployment }, at), setSnapshot);
  }, [pending, launchId, coin, network, deployment]);
  return repair;
}

function scheduleRecovery(
  nextRead: { current: number },
  target: () => number,
  read: (at: number) => ReturnType<typeof recoverCurve>,
  publish: (result: NonNullable<Awaited<ReturnType<typeof recoverCurve>>>) => void,
) {
  let stopped = false;
  let reading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 5_000;
  // Keep a single timer through a burst. New gaps raise the target without postponing it.
  const schedule = () => {
    const wait = Math.max(250, nextRead.current - Date.now()) + Math.round(Math.random() * 500);
    if (document.hidden || reading || stopped) return;
    timer = setTimeout(async () => {
      const at = target();
      if (stopped || document.hidden) return;
      reading = true;
      nextRead.current = Date.now() + delay;
      const result = await read(at).catch(() => null);
      reading = false;
      if (stopped) return;
      if (result) publish(result);
      if (!result || result.checkpoint < target()) {
        delay = Math.min(delay * 2, 30_000);
        schedule();
      }
    }, wait);
  };
  const visibility = () => {
    clearTimeout(timer);
    schedule();
  };
  schedule();
  document.addEventListener("visibilitychange", visibility);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", visibility);
  };
}
