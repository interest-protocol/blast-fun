import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTradesPending } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { LevelControls } from "#web/components/launchpad/chart/use-trade-levels.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useSharedRead } from "#web/lib/query/use-shared-read.ts";
import { ChartCoin } from "./chart-coin.ts";

/** The longest a coin's first marks wait for the answers that place them. */
export const FIRST_MARKS_WAIT_MS = 1_000;

type FirstMarks = Readonly<{
  /** The coin whose marks are on screen: they never hide again. */
  shown: string | null;
  show: (coin: string) => void;
  /** What is left of a coin's wait, in ms, from the first time it is asked for. */
  left: (coin: string) => number;
}>;
/** Null for a chart without the wait. It stands above the plot, which starts again for another candle size. */
export const ChartFirstMarks = createContext<FirstMarks | null>(null);

export function useFirstMarksOnce(): FirstMarks {
  const [shown, show] = useState<string | null>(null);
  const since = useRef<Readonly<{ coin: string; at: number }> | null>(null);
  const left = useCallback((coin: string) => {
    const now = performance.now();
    const began = since.current?.coin === coin ? since.current : { coin, at: now };
    since.current = began;
    return Math.max(0, FIRST_MARKS_WAIT_MS - (now - began.at));
  }, []);
  return useMemo(() => ({ shown, show, left }), [shown, left]);
}

/** Whether the tab streams the coin's pools by now. True without a stream: there is no answer to wait for. */
function useStreamAnswered(coin: string | null): boolean {
  const [answered, setAnswered] = useState<string | null>(null);
  useEffect(() => {
    if (coin === null) return;
    const hub = tabMarketStream();
    if (!hub) return;
    const stop = hub.observe(coin, { trade: () => {}, live: live => { if (live) setAnswered(coin); } });
    return () => stop();
  }, [coin]);
  return answered === coin || typeof WebSocket === "undefined";
}

/** Whether the viewer, the people they follow, or a layer of big trades is still being read. */
function useMarkOwnersPending(): boolean {
  const { signedIn, sessionPending = false } = useSocialViewer();
  const account = useContext(SocialAccountContext);
  const following = useSharedRead(queryKeys.me.followingWallets(account?.account?.account_id), (state) => state?.status === "pending" && state.fetchStatus === "fetching");
  const levels = useContext(LevelControls);
  return sessionPending || (signedIn && account?.status === "loading") || following
    || (levels !== null && ((levels.pending && (levels.on || levels.groups.smart.on)) || (levels.groups?.smart.on && levels.groups.smart.list === "loading")));
}

/**
 * Whether the coin's first marks still wait. Every answer may add trades, and each new trade can regroup the marks around
 * it, so they show once, when the last answer is in or `FIRST_MARKS_WAIT_MS` has passed. The candles never wait. `readings`:
 * whether each read of the marks beside the page's trade list is on its way.
 */
export function useFirstMarksWait(readings: readonly boolean[]): boolean {
  const first = useContext(ChartFirstMarks);
  const coin = useContext(ChartCoin);
  const list = useTradesPending();
  const owners = useMarkOwnersPending();
  const streamed = useStreamAnswered(first && first.shown !== coin ? coin : null);
  const pending = readings.some(Boolean) || owners || !streamed || list;
  useEffect(() => {
    if (!first || coin === null || first.shown === coin) return;
    const { left, show } = first;
    let frame = 0;
    // The last answer's marks take a frame to be laid out, and one more where the chart has just started.
    const release = () => { frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => show(coin)); }); };
    const timer = setTimeout(release, pending ? left(coin) : 0);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [first, coin, pending]);
  return first !== null && coin !== null && first.shown !== coin;
}
