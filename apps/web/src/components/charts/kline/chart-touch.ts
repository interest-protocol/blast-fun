import type { AxisRange, Chart, Crosshair } from "klinecharts";

type ChartTouchOptions = Readonly<{
  onInspect: (() => void) | null;
  /** The crosshair's x, and its y when it is on the price pane; both undefined when it goes (leave, lift). */
  onCrosshair: (x: number | undefined, priceY?: number) => void;
  onPriceRange: (range: AxisRange) => void;
}>;

/** Keep the library's single-touch controls and make two fingers pan and pinch on both axes. */
export function bindChartTouch(
  chart: Chart,
  element: HTMLElement,
  { onInspect, onCrosshair, onPriceRange }: ChartTouchOptions,
): () => void {
  const container = chart.getDom();
  // A finger drags to pan and holds to scrub (the library's long tap): the crosshair then follows the finger, and goes when it lifts.
  // Clearing the library crosshair does not notify the readout.
  const clear = () => {
    chart.executeAction("onCrosshairChange", null as unknown as Crosshair);
    onCrosshair(undefined);
  };
  let swipe: { x: number; y: number; vertical: boolean | null } | null = null;
  let pair: TouchPair | null = null;
  let pinchRange: AxisRange | null = null;
  let pinching = false;
  // Whether this touch is scrubbing: a hold, or a drag from where the last tap left the crosshair.
  let held = false;
  const crosshair = (data?: unknown) => {
    const point = data as Crosshair | undefined;
    const x = point?.x;
    if (x !== undefined && swipe && !swipe.vertical && !held) {
      held = true;
      onInspect?.();
    }
    onCrosshair(x, point?.paneId === "candle_pane" ? point.y : undefined);
  };
  chart.subscribeAction("onCrosshairChange", crosshair);
  // KLineCharts reports no action when the mouse leaves.
  const leave = (event: PointerEvent) => { if (event.pointerType === "mouse") onCrosshair(undefined); };
  element.addEventListener("pointerleave", leave);
  let lifted = 0;
  // A finger landing near the last tap gets the library's crosshair back at once; a new touch starts clear.
  const touch = (event: TouchEvent) => {
    const finger = event.touches[0];
    window.clearTimeout(lifted);
    held = false;
    swipe = finger && event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY, vertical: null } : null;
    clear();
  };
  const beginPinch = (event: TouchEvent) => {
    if (!container) return;
    if (!pinching && event.touches.length < 2) return;
    const fingers = chartTouches(container, event.touches);
    if (!pinching && fingers.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    if (!pinching) {
      window.clearTimeout(lifted);
      cancelChartTouch(container, fingers);
      swipe = null;
      clear();
      pinching = true;
    }
    pair = fingers.length === 2 ? touchPair(fingers[0], fingers[1]) : null;
    pinchRange = null;
  };
  const movePinch = (event: TouchEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!pair || event.touches.length !== 2) return;
    const next = touchPair(event.touches[0], event.touches[1]);
    const pane = chart.getDom("candle_pane", "main")?.getBoundingClientRect();
    if (!next || !pane?.height) return;
    if (next.width !== pair.width) {
      chart.zoomAtCoordinate(next.width / pair.width, { x: pair.x - pane.left, y: pair.y - pane.top });
    }
    if (next.x !== pair.x) chart.scrollByDistance(next.x - pair.x);
    if (next.height !== pair.height || next.y !== pair.y) {
      const priceAxis = chart.getYAxes({ paneId: "candle_pane" })[0];
      // A mouse or axis drag can change the displayed range between pinches.
      const range = pinchRange ?? priceAxis?.getRange();
      const adjusted = priceAxis && range
        ? priceRangeForPinch(range, pair, next, pane, priceAxis.minSpan(chart.getSymbol()?.pricePrecision ?? 0))
        : null;
      if (adjusted) {
        pinchRange = adjusted;
        onPriceRange(adjusted);
      }
    }
    pair = next;
  };
  // Yield a vertical one-finger swipe to page scroll before the library claims it.
  const move = (event: TouchEvent) => {
    if (pinching) return movePinch(event);
    const finger = event.touches[0];
    if (!swipe || swipe.vertical !== null || !finger || event.touches.length > 1) return;
    const dx = Math.abs(finger.clientX - swipe.x), dy = Math.abs(finger.clientY - swipe.y);
    if (dx + dy < 5) return;
    swipe.vertical = !held && dy >= dx / 2;
    if (swipe.vertical && container) cancelChartTouch(container, [finger]);
  };
  // A tap leaves the library's crosshair up; it goes with the finger, after the library's own tap handling.
  const lift = (event: TouchEvent) => {
    if (pinching) {
      event.stopPropagation();
      const fingers = chartTouches(container, event.touches);
      pinching = fingers.length > 0;
      pair = fingers.length === 2 ? touchPair(fingers[0], fingers[1]) : null;
      pinchRange = null;
      return;
    }
    if (event.targetTouches.length) return;
    swipe = null;
    lifted = window.setTimeout(clear);
  };
  element.addEventListener("touchstart", touch, { passive: true });
  element.addEventListener("touchstart", beginPinch, { capture: true, passive: false });
  element.addEventListener("touchmove", move, { capture: true, passive: false });
  element.addEventListener("touchend", lift, true);
  element.addEventListener("touchcancel", lift, true);
  return () => {
    chart.unsubscribeAction("onCrosshairChange", crosshair);
    element.removeEventListener("pointerleave", leave);
    element.removeEventListener("touchstart", touch);
    element.removeEventListener("touchstart", beginPinch, true);
    element.removeEventListener("touchmove", move, true);
    element.removeEventListener("touchend", lift, true);
    element.removeEventListener("touchcancel", lift, true);
    window.clearTimeout(lifted);
  };
}

/** Hand back the library's pending single-finger drag or long press before taking over the pair. */
function cancelChartTouch(container: HTMLElement, fingers: readonly Touch[]) {
  // The library listens on the document root and only reads changedTouches.
  container.ownerDocument.documentElement.dispatchEvent(Object.defineProperty(new Event("touchcancel"), "changedTouches", { value: fingers }));
}

type TouchPair = Readonly<{ x: number; y: number; width: number; height: number }>;

function chartTouches(container: HTMLElement | null, touches: TouchList): Touch[] {
  return Array.from(touches).filter(({ target }) => target instanceof Node && container?.contains(target));
}

function touchPair(first?: Touch, second?: Touch): TouchPair | null {
  if (!first || !second) return null;
  // Small separations make a pinch overly sensitive on the opposite axis.
  return {
    x: (first.clientX + second.clientX) / 2,
    y: (first.clientY + second.clientY) / 2,
    width: Math.max(24, Math.abs(first.clientX - second.clientX)),
    height: Math.max(24, Math.abs(first.clientY - second.clientY)),
  };
}

/** Keep the value under the old midpoint under the new one, at the new zoom. */
function priceRangeForPinch(range: AxisRange, previous: TouchPair, next: TouchPair, pane: DOMRect, minimumSpan: number): AxisRange | null {
  // Leave enough room for several labels at the chart's current precision.
  const span = Math.max(minimumSpan * 8, range.range * previous.height / next.height);
  const anchor = range.to - ((previous.y - pane.top) / pane.height) * range.range;
  const to = anchor + ((next.y - pane.top) / pane.height) * span;
  const from = to - span;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return null;
  return { from, to, range: span, realFrom: from, realTo: to, realRange: span, displayFrom: from, displayTo: to, displayRange: span };
}
