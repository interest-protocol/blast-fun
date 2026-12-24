"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { tabActivityHints } from "#web/components/social/home/activity-hints.ts";
import { spreadMs } from "#web/lib/query/polling.ts";
import { reportCoinView } from "#web/modules/launchpad-telemetry/client.ts";
import { networkAnswers } from "#web/lib/network-answers.ts";

import { coinKey, tabMarketStream } from "../market-stream-hub.ts";
import { useLiveListening } from "./LiveScreen.tsx";

/**
 * The coin page's browser side. It reports the first view of a coin the page
 * shows as tradable (once per page; never for one that is not), and re-reads
 * the page from the server about every `refreshMs` (spread up to 20% per tab)
 * while the tab is visible, so
 * lifecycle changes, conflicts and outages update in place on the same URL.
 * A change of the coin's own identity (its name, symbol, description or icon)
 * re-reads the page at once: the tab's hint stream names the coin, and the
 * page's server read takes the new identity from blast-infra uncached.
 * With `restWhileListening` (the live screen on a healthy read), a tick is skipped while the
 * screen's stream is live and carrying the coin's stats; once it drops, the timer reads again.
 * With no network the page stays as it is, and the first tick that finds one reads it once.
 */
export function CoinLive({
  launchId,
  coinType,
  tradable,
  refreshMs,
  restWhileListening = false,
}: Readonly<{ launchId: string; coinType: string | null; tradable: boolean; refreshMs: number; restWhileListening?: boolean }>) {
  const router = useRouter();
  const listening = useLiveListening();
  const resting = useRef(false);
  const missed = useRef(false);
  useEffect(() => {
    resting.current = restWhileListening && listening;
  }, [restWhileListening, listening]);

  useEffect(() => {
    if (tradable) reportCoinView(launchId);
  }, [launchId, tradable]);

  useEffect(() => {
    let asking = false;
    let stopped = false;
    const timer = window.setInterval(async () => {
      if (asking || document.visibilityState !== "visible" || (resting.current && !missed.current)) return;
      asking = true;
      missed.current = !await networkAnswers();
      asking = false;
      if (!stopped && !missed.current) router.refresh();
    }, spreadMs(refreshMs, Date.now()));
    return () => { stopped = true; window.clearInterval(timer); };
  }, [router, refreshMs]);

  useEffect(() => {
    const hints = coinType === null ? null : tabActivityHints();
    if (hints === null) return undefined;
    const coin = coinKey(coinType);
    const stopTrades = hints.subscribeHints(({ trade }) => {
      // A provisional trade is not on the market stream yet: its committed hint is checked instead.
      if (coin && trade && !trade.provisional && coinKey(trade.coinType) === coin) {
        tabMarketStream()?.checkTradeHint(coin, trade.venue, trade.cursor);
      }
    });
    const stopIdentity = hints.subscribe("coin", (hint) => {
      if (hint?.cause === "hint" && hint.coinType === coinType) router.refresh();
    });
    return () => { stopTrades(); stopIdentity(); };
  }, [router, coinType]);

  return null;
}
