"use client";

import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { useContext, useEffect, useRef, type ReactNode } from "react";
import { SolidActivity, type SolidCue } from "../activity/SolidActivity.tsx";
import { solidLarge } from "../activity/solid-event.ts";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { atLeastPow10, exactAtoms, exactDecimal, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { bxAgo } from "@blast/core/lib/format.ts";
import { touchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { formatTime } from "../coin/coin-format.ts";
import { useLatestActivityTrade } from "../activity/wallet-trades.tsx";
import { dustQuoteUsd, isTradeUnderDollar, tradeFloor } from "../activity/small-trades.ts";
import { recordedTradeUsd, tradeInOtherQuote } from "./last-trade-usd.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { useQuoteUsdState } from "#web/components/social/prices/use-quote-usd.ts";
import { ChartTradeContext, type ChartTradeCue, type ChartTradeSource, type TradePlacement } from "./chart-trade-context.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency.tsx";
import { useChartClock } from "./use-chart-clock.ts";
import styles from "./ChartLastTrade.module.css";

/** Trades closer together than one cue lasts are announced once. */
const CUE_DURATION_MS = 1_000 + T3;

/** `usd`: the trade's recorded dollar value, when the source has one. */
type LastTrade = Pick<ChartTradeCue, "cursor" | "timestampMs" | "side" | "quoteAmount" | "trader"> & Readonly<{ usd?: string | null; venue?: string; pool?: string }>;

/**
 * An accepted stream trade or the latest trade from activity history: on the newest candle of a coin's chart, or
 * in words in the header of a page whose market has no chart.
 */
export function ChartLastTrade({ placement, showAge = false, renderMarker }: Readonly<{
  placement: TradePlacement;
  /** `onChart`: the trade was in the pool whose candles the chart draws, so its own candle can carry it. */
  renderMarker?: (timestamp: number | undefined, content: ReactNode, onChart: boolean) => ReactNode;
  showAge?: boolean;
}>) {
  const source = useContext(ChartTradeContext);
  const history = useLatestActivityTrade();
  const currency = useCoinPriceCurrency();
  const shown = source?.placement === placement ? source : null;
  const { observed, small } = streamTrade(shown, currency);
  const trade = shown ? latestTrade(history, observed) : null;
  const cue = shown && trade === observed && shown.receivedAt !== null && !small ? observed : null;
  const ownRate = useOwnQuoteRate(cue, shown, currency);
  const hidesOwn = useHidesOwn();
  if (!shown) return null;
  // The viewer's own trade, or one that may be theirs, says only "Buy" or "Sell" while they hide their balances.
  const largeBuy = !hidesOwn(trade?.trader ?? null) && isLargeBuy(cue, shown, currency, ownRate, touchAudioDevice() ? 2 : 3);
  const activity = activityCue(trade, shown, cue, largeBuy);
  const content = <SolidHeadline trade={trade} activity={activity} placement={placement} cue={cue} large={largeBuy} showAge={showAge} />;
  if (!renderMarker) return content;
  const pool = trade === observed ? shown.pool : trade?.pool;
  // With no size to say there is nothing to point at, so the chart keeps its marker hidden.
  return renderMarker(activity ? trade?.timestampMs : undefined, content, shown.chartPool === undefined || pool === shown.chartPool);
}

/**
 * The rate of the trade's own quote coin, for the large-buy cue: only for a buy that just landed in another quote coin
 * than the page's (a SUI swap on a USDsui pool) with no recorded value, which the page's rate cannot price. It is the
 * tab's shared stream or its 60 s read.
 */
function useOwnQuoteRate(cue: ChartTradeCue | null, shown: ChartTradeSource | null, currency: ReturnType<typeof useCoinPriceCurrency>) {
  const otherQuote = cue?.side === "buy" && !recordedTradeUsd(shown?.tradeUsd) && currency?.currency === "usd" && tradeInOtherQuote(shown?.quoteType, currency.quoteType);
  return useQuoteUsdState(otherQuote ? shown?.quoteType ?? null : null, { live: true }).rate;
}

/**
 * The stream trade the pill may name: the trade the chart last drew, anything but a tiny trade, which no list or
 * candle counts. `small`: under a dollar, shown quietly with no cue or sound. A pool's stream trade is checked
 * here; a feed's trade (no pool) was picked past dust.
 */
function streamTrade(shown: ChartTradeSource | null, currency: ReturnType<typeof useCoinPriceCurrency>) {
  if (!shown?.trade) return { observed: null, small: false };
  if (shown.poolKey === null) return { observed: shown.trade, small: false };
  // A recorded zero is an unknown size, never a proven tiny trade (`recordedTradeUsd`).
  const size = { usd: recordedTradeUsd(shown.tradeUsd), quote: shown.trade.quoteAmount, decimals: shown.decimals, quoteUsd: dustQuoteUsd(shown.quoteType, currency) };
  return isTradeUnderDollar(size, tradeFloor(false)) ? { observed: null, small: false } : { observed: shown.trade, small: isTradeUnderDollar(size) };
}

function latestTrade(history: ReturnType<typeof useLatestActivityTrade>, observed: ChartTradeCue | null): LastTrade | null {
  if (!history || (observed && compareEventCursors(history.position, observed.cursor) <= 0)) return observed;
  return {
    cursor: history.position,
    timestampMs: history.timestampMs,
    side: history.kind === "curve_buy" || history.kind === "venue_buy" ? "buy" : "sell",
    quoteAmount: history.amounts.quote!,
    trader: history.actor,
    usd: recordedTradeUsd(history.volumeUsd),
    venue: history.kind === "venue_buy" || history.kind === "venue_sell" ? history.source?.split(":")[0] : undefined,
    pool: history.source ?? undefined,
  };
}

/** `ownQuoteUsd`: the trade's own quote rate, for a trade in another quote than the page's. */
function isLargeBuy(cue: ChartTradeCue | null, source: Readonly<{ quoteType?: string | null; tradeUsd?: string | null; decimals: number | null }>, currency: ReturnType<typeof useCoinPriceCurrency>, ownQuoteUsd: string | null, thresholdPower: number) {
  if (cue?.side !== "buy") return false;
  const quote = source.quoteType ? createQuoteOf(source.quoteType) : null;
  if (quote?.symbol === "TEST_SUI") return false;
  const recordedUsd = exactDecimal(recordedTradeUsd(source.tradeUsd));
  if (recordedUsd) return atLeastPow10(recordedUsd, thresholdPower);
  if (!quote || !currency?.quoteType) return false;
  const samePair = quote.quote_type === createQuoteOf(currency.quoteType)?.quote_type;
  const amount = exactAtoms(cue.quoteAmount, source.decimals);
  const rate = exactDecimal(samePair ? currency.rate : ownQuoteUsd);
  return amount !== null && rate !== null && atLeastPow10(multiplyExact(amount, rate), thresholdPower);
}

/** The trade as its cue shows it; null with no trade, or one whose size cannot be said. */
function activityCue(trade: LastTrade | null, source: ChartTradeSource, cue: ChartTradeCue | null, large: boolean): SolidCue | null {
  const paid = trade && exactAtoms(trade.quoteAmount, source.decimals);
  if (!paid || paid.n <= BigInt(0) || !source.symbol) return null;
  const sameTrade = trade.cursor === source.trade?.cursor;
  return {
    cursor: trade.cursor, kind: trade.side, amount: compactTradeValue(paid, source.symbol, "\u00a0"), trader: trade.trader ?? null, fresh: cue !== null,
    large: large || solidLarge(trade.usd ?? (sameTrade ? source.tradeUsd : null)),
    venue: sameTrade ? source.venue ?? source.poolKey?.split(":")[0] : trade.venue,
  };
}

function SolidHeadline({ trade, activity, placement, cue, large, showAge }: Readonly<{
  trade: LastTrade | null;
  activity: SolidCue | null;
  placement: TradePlacement;
  cue: ChartTradeCue | null;
  large: boolean;
  showAge: boolean;
}>) {
  const status = useTradeNotice(cue, large);
  const showLabel = showAge && activity !== null;
  // SolidActivity stays mounted before the first event so it can tell a new print from history.
  return <span data-chart-last-trade={placement}>
    {showLabel && <span>Last trade</span>}
    <SolidActivity cue={activity} showSide={showAge} />
    {showLabel && trade && <TradeAge at={trade.timestampMs} />}
    <span className="sr-only" role="status" ref={status} />
  </span>;
}

function useTradeNotice(cue: ChartTradeCue | null, largeBuy: boolean) {
  const status = useRef<HTMLSpanElement>(null);
  const seenCursor = useRef(cue?.cursor);
  const lastAnnouncement = useRef(-Infinity);

  useEffect(() => {
    if (!cue || (seenCursor.current && compareEventCursors(cue.cursor, seenCursor.current) <= 0)) return;
    seenCursor.current = cue.cursor;
    if (document.visibilityState === "hidden" || (status.current && behindModal(status.current))) return;
    const buy = cue.side === "buy";
    const now = performance.now();
    if (!status.current || now - lastAnnouncement.current < CUE_DURATION_MS) return;
    lastAnnouncement.current = now;
    status.current.textContent = buy ? (largeBuy ? "New large buy" : "New buy") : "New sell";
  }, [cue, largeBuy]);

  return status;
}

function TradeAge({ at }: Readonly<{ at: number }>) {
  const now = useChartClock(1_000, true);
  const age = now === null ? null : bxAgo(at, now);
  return <time className={styles.age} dateTime={new Date(at).toISOString()} title={formatTime(at)}>
    <span>{age === "now" ? "just now" : age && `${age} ago`}</span>
  </time>;
}
