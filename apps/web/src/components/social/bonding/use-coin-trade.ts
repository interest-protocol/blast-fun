import { useEffect, useEffectEvent, useState } from "react";

import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import { touchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { launchProgressBps, parseLaunchSummary } from "@blast/core/modules/launchpad-contract/discovery.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";

/** Venue figures come from the swap itself. Curve figures come from its post-trade launch summary. */
function readTrade(frame: MarketTrade, poolKey: string) {
  if (frame.poolKey !== poolKey) return null;
  if (MIGRATOR_POOL_KEY.test(poolKey)) {
    const { trade, checkpoint } = frame;
    if (trade.kind !== "swap" || trade.trader === null || trade.cursor.split(":")[0] !== String(checkpoint)) return null;
    return { trade, checkpoint, side: trade.side, economics: null, progress: null };
  }
  try {
    const launch = parseLaunchSummary(frame.summary);
    if (launch.poolKey !== poolKey || launch.lifecycle === "migrated") return null;
    const { kind, side } = frame.trade;
    const isUserTrade = kind === side || (kind === "pre_share_buy" && side === "buy");
    return {
      trade: frame.trade,
      side: isUserTrade ? side : null,
      checkpoint: frame.checkpoint,
      economics: launch.economics,
      progress: Number(launchProgressBps(launch)) / 100,
    };
  } catch {
    // Keep the last usable figures until the next trade or the page's regular read.
    return null;
  }
}

type CoinTrade = (NonNullable<ReturnType<typeof readTrade>> & { showCue: boolean; receivedAt: number; lastTrade: MarketTrade["trade"] | null }) | null;

/** The caller keys the card by curve and deployment. Observing the tab's stream opens no connection. */
export function useCoinTrade(coin: string | null, poolKey: string | null, checkpoint: number | null) {
  const { play } = useFeelSound();
  const [missing, setMissing] = useState<number | null>(null);
  const [latest, setLatest] = useState<CoinTrade>(null);
  const receive = useEffectEvent((frame: MarketTrade, activePool: string, live: boolean, prior: CoinTrade): CoinTrade => {
    if (checkpoint !== null && frame.checkpoint < checkpoint) return prior;
    // A venue snapshot already includes every swap at its checkpoint.
    if (frame.checkpoint === checkpoint && MIGRATOR_POOL_KEY.test(activePool)) return prior;
    const tick = readTrade(frame, activePool);
    if (frame.poolKey !== activePool || (prior && compareEventCursors(prior.trade.cursor, frame.trade.cursor) >= 0)) return prior;
    if (!tick) {
      if (!MIGRATOR_POOL_KEY.test(activePool)) setMissing(at => Math.max(at ?? 0, frame.checkpoint));
      return prior;
    }
    return {
      ...tick,
      showCue: live && !frame.historical && solidFresh(frame.trade.timestampMs, Date.now()),
      receivedAt: performance.now(),
      lastTrade: tick.side ? tick.trade : prior?.lastTrade ?? null,
    };
  });
  useEffect(() => {
    const hub = tabMarketStream();
    if (!hub || !coin || !poolKey) return;
    let live = false;
    let current: CoinTrade = null;
    // ChartStream consumes every trade independently. Show an isolated trade at once,
    // but during bursts paint only the newest card summary and cue every 200 ms.
    let timer: ReturnType<typeof setTimeout> | undefined;
    function publish() {
      const shown = current;
      setLatest(shown);
      timer = setTimeout(() => {
        timer = undefined;
        if (shown !== current) publish();
      }, 200);
    }
    const stop = hub.observe(coin, {
      live(connected, pools) {
        live = pools ? pools.get(poolKey) === "live" : connected;
        if (!live) {
          clearTimeout(timer);
          timer = undefined;
          if (current?.showCue) current = { ...current, showCue: false };
          setLatest(current);
        }
      },
      trade(frame) {
        const next = receive(frame, poolKey, live, current);
        if (next === current) return;
        current = next;
        if (timer === undefined) publish();
      },
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [coin, poolKey]);
  useEffect(() => {
    if (touchAudioDevice() || !latest?.showCue || !latest.side || document.visibilityState === "hidden") return;
    const kind = latest.side === "buy" ? "curve-buy" : "curve-sell";
    // Let the same trade's row and chart finish committing before sounding it.
    const frame = requestAnimationFrame(() => play({ kind }));
    const cancel = () => cancelAnimationFrame(frame);
    document.addEventListener("visibilitychange", cancel, { once: true });
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [latest, play]);
  // A complete read at the same checkpoint includes even the last trade in that checkpoint.
  const tick = poolKey && latest && (checkpoint === null || latest.checkpoint > checkpoint) ? latest : null;
  const liveTrade = latest?.showCue && latest.side && (checkpoint === null || latest.checkpoint >= checkpoint);
  return { tick, missing, lastTrade: latest?.lastTrade ?? null, receivedAt: liveTrade ? latest.receivedAt : null };
}
