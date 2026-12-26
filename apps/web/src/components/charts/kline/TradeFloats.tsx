"use client";

import { useContext, useEffect, useEffectEvent, useState } from "react";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { compactUsdText } from "#web/components/social/coin-home/home-model.ts";
import { ChartCoin } from "./chart-coin.ts";
import { addTrade, FLOATS, liveFloats, NO_FLOATS, type FloatState } from "./trade-floats.ts";
import styles from "./TradeFloats.module.css";

/**
 * Each real trade the tab's market stream carries for the chart's coin, as its dollar size rising up a
 * column at the plot's left (`▲ $139` green, `▼ $749` red), then fading. It follows the stream the page
 * already has (`observe` never opens or widens one), so it adds no requests. Only streamed frames float:
 * a catch-up read after a reconnect never does, and a hidden tab queues nothing.
 */
export function TradeFloats({ hidden }: Readonly<{ hidden: boolean }>) {
  const coinType = useContext(ChartCoin);
  const [state, setState] = useState<FloatState>(NO_FLOATS);
  const hidesOwn = useHidesOwn();
  // A float is only an amount: one the viewer hides has nothing left to show.
  const shows = useEffectEvent((trader: string | null) => !hidesOwn(trader));
  useEffect(() => {
    const hub = coinType ? tabMarketStream() : null;
    if (!hub || !coinType) return;
    const stop = hub.observe(coinType, {
      live: () => {},
      trade: ({ trade }) => {
        const usd = trade.volumeUsd === null ? Number.NaN : Number(trade.volumeUsd);
        if (document.hidden || !Number.isFinite(usd) || !shows(trade.trader)) return;
        setState((current) => addTrade(current, { id: trade.cursor, side: trade.side, usd, at: trade.timestampMs }, Date.now()));
      },
    });
    return () => {
      stop();
      setState(NO_FLOATS);
    };
  }, [coinType]);
  // Each row leaves when its fade ends. A timer may fire a little early, so it looks a moment ahead.
  const oldest = state.floats[0]?.bornAt;
  useEffect(() => {
    if (oldest === undefined) return;
    const timer = window.setTimeout(() => setState((current) => liveFloats(current, Date.now() + 50)), Math.max(0, oldest + FLOATS.lifeMs - Date.now()));
    return () => window.clearTimeout(timer);
  }, [oldest]);
  if (!state.floats.length) return null;
  const { floats } = state;
  return (
    <div className={styles.floats} aria-hidden="true" data-hidden={hidden || undefined}>
      {floats.map((row, index) => (
        <span key={row.key} className={styles.float} data-side={row.side} data-tier={row.tier} data-slot={floats.length - 1 - index}>
          {row.side === "buy" ? "▲" : "▼"} {compactUsdText(String(row.usd))}{row.count > 1 ? <small> ×{row.count}</small> : null}
        </span>
      ))}
    </div>
  );
}
