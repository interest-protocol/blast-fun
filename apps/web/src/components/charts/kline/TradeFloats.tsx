"use client";

import { useContext, useEffect, useEffectEvent, useMemo, useState, type ContextType, type ReactNode } from "react";
import { isExecution } from "#web/components/launchpad/chart/chart-live-model.ts";
import { tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { compactUsdText } from "#web/components/social/coin-home/home-model.ts";
import { ChartCoin, LandedFloats } from "./chart-coin.ts";
import { dyn } from "#web/components/blast-ui/csp-style.ts";
import { drawPools, FLOATS, floatSlots, landTrade, liveFloats, NO_FLOATS, type FloatState, type HeldFloatState, type TradeFloat } from "./trade-floats.ts";
import styles from "./TradeFloats.module.css";

/** The point beside the newest candle its trades show at, in px of the plot, and how many rows have room over and under it. */
export type FloatAnchor = Readonly<{ x: number; y: number; above?: number; below?: number }>;

/**
 * Each real trade the tab's market stream carries for the chart's coin, as its dollar size rising up a
 * column at the plot's left (`▲ $139` green, `▼ $749` red), then fading. With `beside`, Live's newest candle, each one lands
 * next to that candle instead: buys stack up from the price, sells down from it. It follows the stream the page
 * already has (`observe` never opens or widens one), so it adds no requests. Only a trade as it lands floats: one
 * recovered or replayed after a reconnect never does, and a hidden tab queues nothing. `pools` are those whose candles
 * are drawn: beside a candle stands only what is in it.
 */
export function TradeFloats({ hidden, beside, pools }: Readonly<{ hidden: boolean; beside?: FloatAnchor; pools?: readonly string[] }>) {
  return <FloatRows state={useTradeFloats(true, ANY_POOL, pools)[0].state} hidden={hidden} beside={beside} />;
}

export function HeldFloats({ live, pools, children }: Readonly<{ live: boolean; pools: readonly string[]; children: ReactNode }>) {
  const [{ state }, setHeld] = useTradeFloats(live, NO_POOL, pools);
  const hidesOwn = useHidesOwn();
  // With every pool taken off there is no chart to say so.
  const none = pools.length === 0;
  useEffect(() => {
    if (none) setHeld((held) => drawPools(held, [], Date.now(), () => false));
  }, [none, setHeld]);
  const value = useMemo(() => live ? { state, draws: (drawn: readonly string[]) => setHeld((held) => drawPools(held, drawn, Date.now(), hidesOwn)) } : null, [live, state, setHeld, hidesOwn]);
  return <LandedFloats value={value}>{children}</LandedFloats>;
}

/** The held rows on the chart that draws `pools`. */
export function LandedRows({ held: { state, draws }, pools, ...place }: Readonly<{ held: NonNullable<ContextType<typeof LandedFloats>>; pools: readonly string[]; hidden: boolean; beside: FloatAnchor }>) {
  const drawn = pools.join();
  const draw = useEffectEvent((known: readonly string[]) => draws(known));
  useEffect(() => {
    draw(drawn ? drawn.split(",") : []);
  }, [drawn]);
  return <FloatRows state={state} pools={pools} {...place} />;
}

const NOTHING_HELD = { state: NO_FLOATS, waiting: [] };
const ANY_POOL: HeldFloatState = { ...NOTHING_HELD, drawn: null };
const NO_POOL: HeldFloatState = { ...NOTHING_HELD, drawn: [] };

function useTradeFloats(enabled: boolean, opening: HeldFloatState, pools?: readonly string[]) {
  const page = useContext(ChartCoin);
  const coinType = enabled ? page : null;
  const [held, setHeld] = useState(opening);
  const { state } = held;
  const hidesOwn = useHidesOwn();
  // A float is only an amount: one the viewer hides has nothing left to show.
  const shows = useEffectEvent(({ poolKey, trade }: MarketTrade) => !hidesOwn(trade.trader) && (!pools || (trade.price !== null && pools.includes(poolKey))));
  useEffect(() => {
    const hub = coinType ? tabMarketStream() : null;
    if (!hub || !coinType) return;
    const stop = hub.observe(coinType, {
      live: () => {},
      trade: (arrival) => {
        const { trade, historical, unseen } = arrival;
        if (historical || unseen || !isExecution(trade)) return;
        const usd = trade.volumeUsd === null ? Number.NaN : Number(trade.volumeUsd);
        if (document.hidden || !Number.isFinite(usd) || !shows(arrival)) return;
        setHeld((current) => landTrade(current, { id: trade.cursor, side: trade.side, usd, at: trade.timestampMs, pool: arrival.poolKey, trader: trade.trader }, Date.now()));
      },
    });
    return () => {
      stop();
      setHeld((current) => ({ ...current, ...NOTHING_HELD }));
    };
  }, [coinType]);
  // A row holds a sum and no names, so what already shows leaves when the viewer hides their balances.
  const { amountsHidden } = useShellPrefs();
  const [hid, setHid] = useState(amountsHidden);
  if (hid !== amountsHidden) {
    setHid(amountsHidden);
    if (amountsHidden) setHeld((current) => ({ ...current, state: NO_FLOATS }));
  }
  // Each row leaves when its fade ends. A timer may fire a little early, so it looks a moment ahead.
  const oldest = state.floats[0]?.bornAt;
  useEffect(() => {
    if (oldest === undefined) return;
    const timer = window.setTimeout(() => setHeld((current) => ({ ...current, state: liveFloats(current.state, Date.now() + 50) })), Math.max(0, oldest + FLOATS.lifeMs - Date.now()));
    return () => window.clearTimeout(timer);
  }, [oldest]);
  return [held, setHeld] as const;
}

/** The room beside the candle holds a sum of trades and their count when the sum has no part: "$12K ×3". */
const amount = ({ usd, count }: TradeFloat, narrow: boolean) => compactUsdText(String(narrow && count > 1 && usd >= 10_000 ? Math.round(usd / 1_000) * 1_000 : usd));

export function FloatRows({ state, hidden, beside, pools }: Readonly<{ state: FloatState; hidden: boolean; beside?: FloatAnchor; pools?: readonly string[] }>) {
  // A pool can be taken off the chart while its trades still show.
  const drawn = pools && new Set(pools);
  const floats = drawn ? state.floats.filter(({ pool }) => !pool || drawn.has(pool)) : state.floats;
  if (!floats.length) return null;
  const slots = floatSlots(floats, beside !== undefined);
  const room = { buy: beside?.above ?? Infinity, sell: beside?.below ?? Infinity };
  return (
    <div className={beside ? styles.beside : styles.floats} aria-hidden="true" data-hidden={hidden || undefined}
      {...(beside && dyn({ transform: `translate(${beside.x}px, ${beside.y}px)` }))}>
      {floats.map((row, index) => (
        <span key={row.key} className={styles.float} data-side={row.side} data-tier={row.tier} data-slot={slots[index]} data-past={slots[index]! >= room[row.side] || undefined}>
          {beside ? (row.side === "buy" ? "B" : "S") : (row.side === "buy" ? "▲" : "▼")} {amount(row, beside !== undefined)}{row.count > 1 ? <small> ×{row.count}</small> : null}
        </span>
      ))}
    </div>
  );
}
