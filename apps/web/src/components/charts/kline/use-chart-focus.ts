import { useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, type RefObject } from "react";
import type { Chart } from "klinecharts";
import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { ChartCandles, ChartMoment, ChartTrader, type ChartTraderMarks } from "#web/components/launchpad/chart/chart-focus.ts";
import { BLAST_MOMENT } from "./kline-studies.ts";
import type { Bar } from "./kline-model.ts";
import type { PersonTrade } from "./people-bubbles.ts";

const MOMENT_GROUP = "blast-moment";
/** A finger or a mouse that went further than this moved the chart. */
const TAP_ROOM = 8;

/** The open trader's own list of trades, as the chart marks everyone's. */
export function traderFills({ address, fills }: ChartTraderMarks): PersonTrade[] {
  return fills.map(({ id, timestampMs, side, usd, tokens }) => ({
    id, address, timestampMs, side, usd: usd === null ? null : Number(usd), labels: [], meme: tokens === null ? null : BigInt(tokens),
  }));
}

type OpenTrader = Readonly<{ trader: ChartTraderMarks; fills: readonly PersonTrade[] }>;

/**
 * The marks with every trade of the open trader, whatever layers and sizes are on. Their list replaces what the chart
 * knew of them (`known`: also of trades no layer shows, so a filter never changes what a trade says).
 */
export function withTrader(shown: readonly PersonTrade[], open: OpenTrader | null, known: readonly PersonTrade[] = shown): readonly PersonTrade[] {
  if (!open) return shown;
  const { trader, fills } = open;
  const ids = new Set(fills.map(({ id }) => id));
  const read = new Map(known.filter(({ id }) => ids.has(id)).map(trade => [trade.id, trade]));
  return [...shown.filter(({ id, address }) => address !== trader.address && !ids.has(id)),
    // The chart's own reading of a trade has what was paid and the wallet's labels. The dollars are the list's, when it has them.
    ...fills.map(fill => {
      const trade = read.get(fill.id);
      return trade ? { ...trade, usd: fill.usd ?? trade.usd } : fill;
    })];
}

export function useOpenTrader() {
  const trader = useContext(ChartTrader);
  return useMemo(() => trader && { trader, fills: traderFills(trader) }, [trader]);
}

/** An upright line and a word at the trade the viewer pressed in the list, until they ask for another moment. */
export function useMomentMark(chart: RefObject<Chart | null>, bars: readonly Bar[], interval: CandleInterval, theme: string) {
  const moment = useContext(ChartMoment);
  const side = moment?.side;
  // A trade whose candle is not on the chart has no place there.
  const bucket = moment ? candleBucketStart(interval, moment.timestampMs) : null;
  const place = bars.find(({ timestamp }) => timestamp === bucket)?.timestamp;
  useLayoutEffect(() => {
    const current = chart.current;
    if (!current) return;
    current.removeOverlay({ groupId: MOMENT_GROUP });
    if (place !== undefined) current.createOverlay({ name: BLAST_MOMENT, groupId: MOMENT_GROUP, lock: true, extendData: side === "buy" ? "Buy" : "Sell", points: [{ timestamp: place }] });
  }, [chart, place, side, theme]);
}

/**
 * One candle's trades: while the list asks, a press on a candle answers with its first and last millisecond. A drag
 * still moves the chart. With the keyboard, Enter takes the candle the arrow keys are on.
 */
export function useCandleTap(host: RefObject<HTMLElement | null>, chart: RefObject<Chart | null>, bars: readonly Bar[], interval: CandleInterval, read: () => number | null) {
  const candles = useContext(ChartCandles);
  const { offer, asked = false } = candles ?? {};
  const any = bars.length > 0;
  useEffect(() => any ? offer?.() : undefined, [any, offer]);
  const show = useEffectEvent((from: number | null | undefined) => {
    if (from != null) candles?.show(from, from + candleIntervalMs(interval) - 1);
  });
  const stepped = useEffectEvent(read);
  const cancel = useEffectEvent(() => candles?.cancel());
  useEffect(() => {
    const plot = host.current;
    if (!asked || !plot) return;
    let start: Readonly<{ x: number; y: number }> | null = null;
    const down = (event: PointerEvent) => { start = event.isPrimary ? { x: event.clientX, y: event.clientY } : null; };
    const up = (event: PointerEvent) => {
      const moved = !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_ROOM;
      start = null;
      if (moved || event.button > 0) return;
      const pane = chart.current?.getDom("candle_pane", "main")?.getBoundingClientRect();
      if (!pane || event.clientX < pane.left || event.clientX > pane.right || event.clientY > pane.bottom) return;
      show(candleAt(chart.current!, event.clientX - pane.left));
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") return cancel();
      if (event.key !== "Enter" || event.target !== plot) return;
      event.preventDefault();
      show(stepped());
    };
    plot.toggleAttribute("data-asked", true);
    // Before the library, which keeps its own presses to itself.
    plot.addEventListener("pointerdown", down, true);
    plot.addEventListener("pointerup", up, true);
    document.addEventListener("keydown", key);
    return () => {
      plot.removeAttribute("data-asked");
      plot.removeEventListener("pointerdown", down, true);
      plot.removeEventListener("pointerup", up, true);
      document.removeEventListener("keydown", key);
    };
  }, [asked, host, chart]);
}

/** The candle under `x`; none before the first one and after the newest. */
function candleAt(chart: Chart, x: number): number | undefined {
  const dataIndex = [chart.convertFromPixel([{ x, y: 0 }], { paneId: "candle_pane" })].flat()[0]?.dataIndex;
  return dataIndex === undefined ? undefined : chart.getDataList()[dataIndex]?.timestamp;
}
