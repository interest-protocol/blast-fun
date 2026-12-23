"use client";

import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { SolidActivity, type SolidCue } from "../activity/SolidActivity.tsx";
import { solidLarge } from "../activity/solid-event.ts";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { atLeastPow10, exactAtoms, exactDecimal, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { bxAgo } from "@blast/core/lib/format.ts";
import { touchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { EASE_OUT, T1, T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { prefersReducedMotion, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { formatAmountShort, formatTime } from "../coin/coin-format.ts";
import { useLatestActivityTrade } from "../activity/wallet-trades.tsx";
import { dustQuoteUsd, isTradeUnderDollar, tradeFloor } from "../activity/small-trades.ts";
import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";
import { lastTradeUsd, recordedTradeUsd, tradeInOtherQuote } from "./last-trade-usd.ts";
import { useQuoteUsdState } from "#web/components/social/prices/use-quote-usd.ts";
import { ChartTradeContext, type ChartTradeCue, type ChartTradeSource, type TradePlacement } from "./chart-trade-context.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency.tsx";
import { useChartClock } from "./use-chart-clock.ts";
import styles from "./ChartLastTrade.module.css";

const FADE_OUT_START_MS = 1_000;
const CUE_DURATION_MS = FADE_OUT_START_MS + T3;
const MAX_QUOTE_ATOMS = BigInt("18446744073709551615"); // On-chain coin amounts are u64.

/** `usd`: the trade's recorded dollar value, when the source has one. */
type LastTrade = Pick<ChartTradeCue, "cursor" | "timestampMs" | "side" | "quoteAmount"> & Readonly<{ usd?: string | null; venue?: string }>;

/** An accepted stream trade or the latest trade from activity history. */
export function ChartLastTrade({ placement = "chart", playSound = false, showAge = false, renderMarker }: Readonly<{
  placement?: TradePlacement;
  renderMarker?: (timestamp: number | undefined, content: ReactNode) => ReactNode;
  playSound?: boolean;
  showAge?: boolean;
}> = {}) {
  const source = useContext(ChartTradeContext);
  const history = useLatestActivityTrade();
  const currency = useCoinPriceCurrency();
  const shown = source && (source.placement ?? "chart") === placement ? source : null;
  const { observed, small } = streamTrade(shown, currency);
  const trade = shown ? latestTrade(history, observed) : null;
  const { usd, ownRate } = useLastTradeUsd(trade, trade === observed ? shown?.tradeUsd : trade?.usd, shown, currency);
  if (!shown) return null;
  const cue = trade === observed && shown.receivedAt !== null && !small ? observed : null;
  const largeBuy = placement !== "chart" && isLargeBuy(cue, shown, currency, ownRate, touchAudioDevice() ? 2 : 3);
  if (placement !== "chart") {
    const content = <SolidHeadline trade={trade} source={shown} cue={cue} large={largeBuy} playSound={playSound} showAge={showAge} />;
    return renderMarker ? renderMarker(trade?.timestampMs, content) : content;
  }
  return <LastTradeSlot trade={trade} usd={usd} cue={cue} decimals={shown.decimals} symbol={shown.symbol}
    placement={placement} playSound={playSound} largeBuy={largeBuy} />;
}

/**
 * The trade in dollars when the page shows USD. A trade in another quote coin than the page's (a SUI
 * swap on a USDsui pool) with no recorded value takes that coin's own rate: the tab's shared stream or
 * its 60 s read, never the page's rate. While the rate that prices it is read (the page's for its own
 * quote, the trade's own for another), the amount holds a skeleton rather than show the quote coin first.
 * `ownRate`: that other quote's rate, for the large-buy cue.
 */
function useLastTradeUsd(trade: LastTrade | null, recordedUsd: string | null | undefined, shown: ChartTradeSource | null, currency: ReturnType<typeof useCoinPriceCurrency>) {
  const otherQuote = !!trade && !recordedTradeUsd(recordedUsd) && currency?.currency === "usd" && tradeInOtherQuote(shown?.quoteType, currency.quoteType);
  const own = useQuoteUsdState(otherQuote ? shown?.quoteType ?? null : null, { live: true });
  if (!trade || !shown) return { usd: null, ownRate: own.rate };
  const usd = lastTradeUsd(trade.quoteAmount, recordedUsd, shown, currency, own.rate) ?? (own.pending || (!otherQuote && currency?.pending) ? NO_VALUE : null);
  return { usd, ownRate: own.rate };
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
    usd: recordedTradeUsd(history.volumeUsd),
    venue: history.kind === "venue_buy" || history.kind === "venue_sell" ? history.source?.split(":")[0] : undefined,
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

function SolidHeadline({ trade, source, cue, large, playSound, showAge }: Readonly<{
  trade: LastTrade | null;
  source: ChartTradeSource;
  cue: ChartTradeCue | null;
  large: boolean;
  playSound: boolean;
  showAge: boolean;
}>) {
  const { amountsHidden } = useShellPrefs();
  const status = useTradeNotice(cue, playSound, large && !amountsHidden);
  const paid = trade && exactAtoms(trade.quoteAmount, source.decimals);
  const amount = paid && paid.n > BigInt(0) && source.symbol ? compactTradeValue(paid, source.symbol, "\u00a0") : null;
  const sameTrade = trade?.cursor === source.trade?.cursor;
  const activity: SolidCue | null = trade && amount ? {
    cursor: trade.cursor, kind: trade.side, amount, fresh: cue !== null,
    large: large || solidLarge(trade.usd ?? (sameTrade ? source.tradeUsd : null)),
    venue: sameTrade ? source.venue ?? source.poolKey?.split(":")[0] : trade.venue,
  } : null;
  return <TradeHeadline activity={activity} labelled={showAge} timestamp={trade?.timestampMs} status={status} />;
}

/** Keep SolidActivity mounted before the first event so it can distinguish a new print from history. */
export function TradeHeadline({ activity, labelled = true, timestamp, status }: Readonly<{
  activity: SolidCue | null; labelled?: boolean; timestamp?: number; status?: RefObject<HTMLSpanElement | null>;
}>) {
  const showLabel = labelled && activity !== null;
  return <span data-chart-last-trade="headline">
    {showLabel && <span>Last trade</span>}
    <SolidActivity cue={activity} showSide={labelled} />
    {showLabel && timestamp != null && <TradeAge at={timestamp} />}
    {status && <span className="sr-only" role="status" ref={status} />}
  </span>;
}

function LastTradeSlot({ trade, usd, cue, decimals, symbol, placement, playSound, largeBuy }: Readonly<{
  trade: LastTrade | null;
  usd: string | null;
  cue: ChartTradeCue | null;
  decimals: number | null;
  symbol: string;
  placement: TradePlacement;
  playSound: boolean;
  largeBuy: boolean;
}>) {
  const { amountsHidden } = useShellPrefs();
  const headline = placement === "headline";
  // Reserve the same number of lines for every trade size in this quote currency.
  const widthSample = useMemo(() => {
    if (decimals == null) return "Sell";
    const digits = Math.max(formatAmountShort(MAX_QUOTE_ATOMS, decimals).length, formatAmountShort(BigInt(1), decimals).length);
    const side = headline ? "Large buy" : "Sell";
    return `${side} · ${"8".repeat(digits)} ${symbol}`;
  }, [decimals, headline, symbol]);
  const fill = useTradeFill(cue, trade?.side, headline);
  const highlight = largeBuy && !amountsHidden;
  const status = useTradeNotice(headline ? cue : null, playSound, highlight);
  return <div className={styles.slot} data-chart-last-trade={placement} data-idle={!trade || undefined}>
    <span className={styles.label} data-idle={!trade || undefined}>Last trade{trade && <> <TradeAge at={trade.timestampMs} /></>}</span>
    <span aria-hidden="true" className={styles.measure} data-width-sample={widthSample} />
    {trade && <LastTradeValue trade={trade} usd={usd} decimals={decimals} symbol={symbol} hidden={amountsHidden} highlight={highlight} fill={fill} />}
    {headline && <span className="sr-only" role="status" ref={status} />}
  </div>;
}

function LastTradeValue({ trade, usd, decimals, symbol, hidden, highlight, fill }: Readonly<{
  trade: LastTrade; usd: string | null; decimals: number | null; symbol: string; hidden: boolean; highlight: boolean;
  fill: RefObject<HTMLSpanElement | null>;
}>) {
  const side = trade.side === "sell" ? "Sell" : highlight ? "Large buy" : "Buy";
  const quote = decimals === null ? null : formatAmountShort(trade.quoteAmount, decimals) + " " + symbol;
  const shown = usd ?? quote;
  const amount = shown !== null && hidden ? HIDDEN_AMOUNT : shown;
  return <span className={styles.value} data-trade-cue={trade.side}>
    <span aria-hidden="true" className={styles.fill} ref={fill} />
    <span className={styles.text}>{side}{amount !== null && <>{" · "}{amount === NO_VALUE ? <WaitingFigure sample="00.0K" /> : amount}</>}</span>
  </span>;
}

function useTradeNotice(cue: ChartTradeCue | null, playSound: boolean, largeBuy: boolean) {
  const status = useRef<HTMLSpanElement>(null);
  const seenCursor = useRef(cue?.cursor);
  const lastAnnouncement = useRef(-Infinity);
  const { play } = useFeelSound();

  useEffect(() => {
    if (!cue || (seenCursor.current && compareEventCursors(cue.cursor, seenCursor.current) <= 0)) return;
    seenCursor.current = cue.cursor;
    if (document.visibilityState === "hidden" || (status.current && behindModal(status.current))) return;
    const buy = cue.side === "buy";
    if (playSound) {
      const kind = buy && largeBuy && touchAudioDevice() ? "curve-big-buy" : buy ? "curve-buy" : "curve-sell";
      play({ kind });
    }
    const now = performance.now();
    if (!status.current || now - lastAnnouncement.current < CUE_DURATION_MS) return;
    lastAnnouncement.current = now;
    status.current.textContent = buy ? (largeBuy ? "New large buy" : "New buy") : "New sell";
  }, [cue, play, playSound, largeBuy]);

  return status;
}

function useTradeFill(cue: ChartTradeCue | null, side: LastTrade["side"] | undefined, headline: boolean) {
  const fill = useRef<HTMLSpanElement>(null);
  const animation = useRef<Animation | null>(null);
  // A retained cursor can supply the text on mount without replaying its animation.
  const seenCursor = useRef(cue?.cursor);
  const lastArrival = useRef(-Infinity);
  const cursor = cue?.cursor;

  useLayoutEffect(() => {
    const layer = fill.current;
    if (!layer?.animate || prefersReducedMotion()) return;
    const current = animation.current;
    if (current && layer.dataset.fillSide !== side) {
      const opacity = Number(getComputedStyle(layer).opacity);
      current.cancel();
      animation.current = null;
      if (opacity > 0) layer.animate([{ opacity, easing: EASE_OUT }, { opacity: 0 }], { duration: T1 });
    }
    if (!cursor || !side || (seenCursor.current && compareEventCursors(cursor, seenCursor.current) <= 0)) return;
    seenCursor.current = cursor;
    if (document.visibilityState === "hidden" || behindModal(layer)) return;
    const now = performance.now();
    const quiet = now - lastArrival.current >= CUE_DURATION_MS;
    lastArrival.current = now;
    if (!quiet) return;
    layer.dataset.fillSide = side;
    animation.current = layer.animate([
      { opacity: 0, easing: EASE_OUT, ...(headline && { transform: "scale(.96)" }) },
      { opacity: 1, offset: T1 / CUE_DURATION_MS, ...(headline && { transform: "scale(1)" }) },
      { opacity: 1, offset: FADE_OUT_START_MS / CUE_DURATION_MS, easing: EASE_OUT },
      { opacity: 0 },
    ], { duration: CUE_DURATION_MS });
  }, [cursor, headline, side]);

  return fill;
}

function TradeAge({ at }: Readonly<{ at: number }>) {
  const now = useChartClock(1_000, true);
  const age = now === null ? null : bxAgo(at, now);
  return <time className={styles.age} dateTime={new Date(at).toISOString()} title={formatTime(at)}>
    <span>{age === "now" ? "just now" : age && `${age} ago`}</span>
  </time>;
}
