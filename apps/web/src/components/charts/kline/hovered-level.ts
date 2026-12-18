import { useEffect, useState, type RefObject } from "react";
import type { Chart, Coordinate, Crosshair } from "klinecharts";
import type { TradeLevel } from "./trade-levels.ts";

/** How far, in px, the pointer may be from a level's line for its name to show. */
export const LEVEL_HOVER_REACH = 10;

/** The value of the level whose line is nearest `y` within the reach, or null. Lines are pane px, as the crosshair is. */
export function nearestLevel(y: number | undefined, levels: readonly Pick<TradeLevel, "value">[], pixel: (value: number) => number | undefined): number | null {
  if (y === undefined) return null;
  let best: number | null = null;
  let gap = LEVEL_HOVER_REACH;
  for (const { value } of levels) {
    const at = pixel(value);
    if (at === undefined || Math.abs(at - y) > gap) continue;
    gap = Math.abs(at - y);
    best = value;
  }
  return best;
}

/**
 * The trade level under the crosshair (mouse, or a touch inspection's long press). Its name shows only while pointed at,
 * like Pump: the lines stay on the plot, the words wait, so nine labels never cover the candles.
 */
export function useHoveredLevel(chart: RefObject<Chart | null>, levels: readonly TradeLevel[] | null | undefined) {
  const [hovered, setHovered] = useState<number | null>(null);
  useEffect(() => {
    const current = chart.current;
    if (!current || !levels?.length) return;
    const pixel = (value: number) => (current.convertToPixel({ value }, { paneId: "candle_pane" }) as Partial<Coordinate>).y;
    const onCrosshair = (data?: unknown) => {
      const { y, paneId } = (data ?? {}) as Crosshair;
      setHovered(paneId === "candle_pane" ? nearestLevel(y, levels, pixel) : null);
    };
    current.subscribeAction("onCrosshairChange", onCrosshair);
    return () => { current.unsubscribeAction("onCrosshairChange", onCrosshair); };
  }, [chart, levels]);
  return levels?.length ? hovered : null;
}
