import type { AxisRange, Chart } from "klinecharts";
import { bindChartMouse, bindChartWheel } from "../chart-input.ts";
import { pointerX, zoomFactor } from "../tradingview-model.ts";
import { priceRangeAt } from "./chart-touch.ts";

/** A double click places a measure's last point; it is not also the plot's reset. */
const PLACED_MS = 500;

/** Whether the last press took hold of one of the viewer's drawings, for the plot to leave that press to it. */
export function drawingPointer() {
  let held = false;
  // Until the next press: a double click tells of itself once its second press is already let go.
  let hit = false;
  let placedAt = -Infinity;
  const drops = new Set<() => void>();
  return {
    /** A second finger or a call broke the press off: the drawing goes back to where it was. */
    breakOff() { if (held) for (const drop of drops) drop(); held = false; },
    onBreakOff(tell: () => void) { drops.add(tell); return () => { drops.delete(tell); }; },
    /** A press begins, before the library finds what is under it: a hover can be stale once the wheel moved the plot. */
    press() { held = hit = false; },
    hold() { held = hit = true; },
    placed() { placedAt = performance.now(); },
    /** Let go, and kept where it was put. */
    release() { held = false; },
    holds: () => held,
    /** The press was on a drawing, or placed its last point. */
    busy: () => hit || performance.now() - placedAt < PLACED_MS,
  };
}
export type DrawingPointer = ReturnType<typeof drawingPointer>;

type MouseControls = {
  drawing: DrawingPointer;
  currentPrice: () => number | null;
  minSpacing: () => number;
  price: (range: AxisRange | null) => void;
  reset: () => void;
  navigated: () => void;
  zoomedAtRight: () => void;
};

function markAt(event: Event) {
  return event.target instanceof Element && event.target.closest('[data-traders], [data-chart-signal], [data-chart-last-trade="candle"]');
}

export function bindKLineMouse(chart: Chart, host: HTMLElement, { drawing, currentPrice, minSpacing, price, reset, navigated, zoomedAtRight }: MouseControls) {
  const plot = chart.getDom("candle_pane", "main")!;
  const stage = host.parentElement!;
  const { min, max } = chart.getLayoutOptions().barSpaceLimit;
  const unbindWheel = bindChartWheel(stage, {
    capture: true,
    accepts: event => host.contains(event.target as Node) || !!markAt(event)
      || (event.target instanceof Element && !!event.target.closest("[data-chart-legend]")),
    pan(pixels) { chart.scrollByDistance(-pixels); navigated(); },
    zoom(pixels, clientX) {
      // Keep the live gutter fixed. In history the right offset is zero.
      const x = clientX === null
        ? (chart.getSize("candle_pane", "main")?.width ?? plot.clientWidth) - chart.getOffsetRightDistance()
        : pointerX(clientX, plot.getBoundingClientRect().left) ?? plot.clientWidth / 2;
      const before = chart.getBarSpace().bar;
      const factor = zoomFactor(pixels, before / minSpacing());
      const margin = 1e-10;
      const limit = factor < 1 ? max : min;
      if (factor === 1 || Math.abs(before - limit) <= margin) return false;
      const anchor = { x, y: 0 };
      const scale = Math.min(max / before, 1 / factor);
      chart.zoomAtCoordinate(scale, anchor);
      // KLineCharts recomputes spacing from the ratio and rejects even a rounding error outside its limits.
      if (chart.getBarSpace().bar === before && Math.abs(before * scale - limit) <= margin) {
        const inside = factor < 1 ? max - margin : min + margin;
        chart.zoomAtCoordinate(inside / before, anchor);
      }
      if (chart.getBarSpace().bar === before) return false;
      if (clientX === null) zoomedAtRight();
      else navigated();
    },
  });
  // Only count native zoom/scroll actions during a gesture. A data write can emit them too.
  function nativeNavigation(limit: boolean) {
    if (limit) chart.setLayoutOptions({ barSpaceLimit: { min: minSpacing() } });
    chart.subscribeAction("onZoom", navigated);
    chart.subscribeAction("onScroll", navigated);
    return () => {
      chart.unsubscribeAction("onZoom", navigated);
      chart.unsubscribeAction("onScroll", navigated);
      if (limit) chart.setLayoutOptions({ barSpaceLimit: { min } });
    };
  }
  function keydown(event: KeyboardEvent) {
    if (!event.shiftKey || !["Minus", "NumpadSubtract", "Equal", "NumpadAdd", "ArrowLeft", "ArrowRight"].includes(event.code)) return;
    // A control may stop the event before it reaches the library at document bubble.
    window.setTimeout(nativeNavigation(event.code === "Minus" || event.code === "NumpadSubtract"), 0);
  }
  document.addEventListener("keydown", keydown, true);

  // KLineCharts binds its pressed move on the root at mousedown. Disable its press-relative
  // scroll only if the move reaches that listener, keeping its crosshair and click cancellation.
  const panned = new WeakSet<MouseEvent>();
  function nativeMove(event: MouseEvent) {
    if (!panned.has(event)) return;
    chart.setScrollEnabled(false);
    document.addEventListener("mousemove", restoreScroll, { once: true });
  }
  function restoreScroll() { chart.setScrollEnabled(true); }
  document.documentElement.addEventListener("mousemove", nativeMove);

  let draggedMark: Element | null = null;
  function click(event: MouseEvent) {
    if (event.detail && draggedMark && draggedMark === markAt(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
    draggedMark = null;
  }
  function dragStart(event: DragEvent) {
    if (markAt(event)) event.preventDefault();
  }
  stage.addEventListener("click", click, true);
  stage.addEventListener("dragstart", dragStart);

  const onAxis = (event: MouseEvent) => chart.getDom("candle_pane", "yAxis")?.contains(event.target as Node);
  const unbindMouse = bindChartMouse(stage, event => {
    draggedMark = null;
    drawing.press();
    const mark = markAt(event);
    const target = event.target as Node;
    if (chart.getDom("x_axis_pane", "main")?.contains(target)) return { end: nativeNavigation(true) };
    const scaling = onAxis(event);
    const pricePane = !!mark || plot.contains(target);
    if (!scaling && !pricePane) {
      const panes = chart.getPaneOptions();
      if (!Array.isArray(panes) || !panes.some(({ id }) => chart.getDom(id, "main")?.contains(target))) return;
    }
    const axis = chart.getYAxes({ paneId: "candle_pane" })[0];
    const height = chart.getSize("candle_pane", "main")?.height;
    if (!axis || !height) return;
    const range = axis.getRange();
    // The price tag can differ from the close of an old candle. Use it only inside both axes.
    const now = scaling && chart.getVisibleRange().realTo >= chart.getDataList().length ? currentPrice() : null;
    const start = now !== null && now >= range.from && now <= range.to
      ? height * (range.realTo - (axis.valueToRealValue?.(now, { range }) ?? now)) / range.realRange : event.clientY - plot.getBoundingClientRect().top;
    const minimum = Math.min(range.realRange, axis.minSpan(chart.getSymbol()?.pricePrecision ?? 0) * 8);
    const place = (from: typeof range, y: number, span: number) => {
      const next = priceRangeAt(from, start, y, height, span, axis);
      if (next) price(next);
    };
    if (scaling) {
      event.stopPropagation();
      return (_, dy) => place(range, start, Math.max(minimum, range.realRange * Math.exp(dy / height)));
    }
    let previous = 0;
    // Prices can rescale during the sideways part. Move them from where they stand when they start to follow.
    let held: typeof range | undefined;
    return (dx, _, priceTravel, move) => {
      // The library moves the drawing it found under the press: the candles stay.
      if (drawing.holds()) return;
      if (priceTravel !== null) held ??= axis.getRange();
      if (mark) {
        if (!draggedMark) mark.dispatchEvent(new MouseEvent("mouseleave"));
        draggedMark = mark;
        move.stopPropagation();
      } else panned.add(move);
      // A live update resets the library's scroll origin. Apply only the distance since the last move.
      if (dx !== previous) chart.scrollByDistance(dx - previous);
      previous = dx;
      navigated();
      if (pricePane && held) place(held, start + (priceTravel ?? 0), held.realRange);
    };
  }, event => {
    if (onAxis(event)) price(null);
    else if (plot.contains(event.target as Node) && !drawing.busy()) reset();
  });
  return () => {
    document.removeEventListener("keydown", keydown, true);
    document.documentElement.removeEventListener("mousemove", nativeMove);
    document.removeEventListener("mousemove", restoreScroll);
    stage.removeEventListener("click", click, true);
    stage.removeEventListener("dragstart", dragStart);
    unbindWheel();
    unbindMouse();
  };
}
