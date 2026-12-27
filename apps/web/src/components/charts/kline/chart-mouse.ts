import type { AxisRange, Chart } from "klinecharts";
import { bindChartMouse, bindChartWheel } from "../chart-input.ts";
import { pointerX, zoomFactor } from "../tradingview-model.ts";
import { priceRangeAt } from "./chart-touch.ts";

type MouseControls = {
  currentPrice: () => number | null;
  minSpacing: () => number;
  price: (range: AxisRange | null) => void;
  reset: () => void;
  navigated: () => void;
};

export function bindKLineMouse(chart: Chart, host: HTMLElement, { currentPrice, minSpacing, price, reset, navigated }: MouseControls) {
  const plot = chart.getDom("candle_pane", "main")!;
  const unbindWheel = bindChartWheel(host, {
    capture: true,
    pan(pixels) { chart.scrollByDistance(-pixels); navigated(); },
    zoom(pixels, clientX) {
      const x = pointerX(clientX, plot.getBoundingClientRect().left) ?? plot.clientWidth / 2;
      const factor = zoomFactor(pixels, chart.getBarSpace().bar / minSpacing());
      if (factor === 1) return;
      chart.zoomAtCoordinate(1 / factor, { x, y: 0 });
      navigated();
    },
  });
  // The library handles time-axis drags and Shift-minus itself. Leave its touch limits alone.
  function limitNativeZoom() {
    const min = chart.getLayoutOptions().barSpaceLimit.min;
    chart.setLayoutOptions({ barSpaceLimit: { min: minSpacing() } });
    return () => chart.setLayoutOptions({ barSpaceLimit: { min } });
  }
  function keydown(event: KeyboardEvent) {
    if (event.shiftKey && (event.code === "Minus" || event.code === "NumpadSubtract")) window.setTimeout(limitNativeZoom(), 0);
  }
  document.addEventListener("keydown", keydown, true);
  const onAxis = (event: MouseEvent) => chart.getDom("candle_pane", "yAxis")?.contains(event.target as Node);
  const unbindMouse = bindChartMouse(host, event => {
    if (chart.getDom("x_axis_pane", "main")?.contains(event.target as Node)) return { end: limitNativeZoom() };
    const scaling = onAxis(event);
    if (!scaling && !plot.contains(event.target as Node)) return;
    const axis = chart.getYAxes({ paneId: "candle_pane" })[0];
    const height = chart.getSize("candle_pane", "main")?.height;
    if (!axis || !height) return;
    // Leave plot clicks, crosshair and horizontal drag to KLineCharts. Its axis drag scales about the middle.
    if (scaling) event.stopPropagation();
    const range = axis.getRange();
    // The price tag can differ from the close of an old candle. Anchor its exact value, before pixel rounding.
    const now = scaling && chart.getVisibleRange().realTo >= chart.getDataList().length ? currentPrice() : null;
    const start = now === null ? event.clientY - plot.getBoundingClientRect().top : height * (range.to - now) / range.range;
    const minimum = Math.min(range.range, axis.minSpan(chart.getSymbol()?.pricePrecision ?? 0) * 8);
    return (_, dy, vertical) => {
      if (!scaling && !vertical) return navigated();
      const span = scaling ? Math.max(minimum, range.range * Math.exp(dy / height)) : range.range;
      const next = priceRangeAt(range, start, scaling ? start : start + dy, height, span);
      if (next) price(next);
    };
  }, event => {
    if (onAxis(event)) price(null);
    else if (plot.contains(event.target as Node)) reset();
  });
  return () => {
    document.removeEventListener("keydown", keydown, true);
    unbindWheel();
    unbindMouse();
  };
}
