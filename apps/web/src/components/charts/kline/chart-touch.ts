import type { AxisRange, Chart, Crosshair, YAxis } from "klinecharts";
import type { DrawingPointer } from "./chart-mouse.ts";
import { drawable } from "./price-scale.ts";

type ChartTouchOptions = Readonly<{
  /** Whether the finger took hold of one of the viewer's drawings: then it drags that, up and down too. */
  drawing?: DrawingPointer;
  onInspect: (() => void) | null;
  /** The crosshair's x, and its y when it is on the price pane; both undefined when it goes (leave, lift). */
  onCrosshair: (x: number | undefined) => void;
  onPriceRange: (range: AxisRange) => void;
  /** The thinnest candles a pinch zooms out to, px; the library's own limit without it. */
  minSpacing?: () => number;
}>;

/** The library keeps this much of the prices' foot, px, for the line between two panes. */
const SEPARATOR = 8;

/** A finger that lands this near the screen's left edge, px, is on its way back to the last page. */
const BACK_SWIPE = 20;

/** Keep the library's single-touch controls and make two fingers pan and pinch on both axes. */
export function bindChartTouch(
  chart: Chart,
  element: HTMLElement,
  { drawing, onInspect, onCrosshair, onPriceRange, minSpacing }: ChartTouchOptions,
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
  // Where the finger that drags a drawing last was on the prices. The library ends a press only there.
  let grip: Touch | null = null;
  const divided = () => {
    const panes = chart.getPaneOptions();
    return Array.isArray(panes) && panes.some(({ id }) => id !== "candle_pane" && id !== "x_axis_pane");
  };
  const onPrices = ({ clientX, clientY }: Touch) => {
    const plot = chart.getDom("candle_pane", "main")?.getBoundingClientRect();
    return !!plot && clientX >= plot.left && clientX < plot.right && clientY >= plot.top && clientY < plot.bottom - (divided() ? SEPARATOR : 0);
  };
  /** Puts a dragged drawing back, and ends its press in the library as well: it would follow the next finger. */
  const breakOff = () => {
    if (!drawing?.holds()) return;
    drawing.breakOff();
    if (container && grip) cancelChartTouch(container, [grip]);
  };
  // Whether this touch is scrubbing: a hold, or a drag from where the last tap left the crosshair.
  let held = false;
  const crosshair = (data?: unknown) => {
    const point = data as Crosshair | undefined;
    const x = point?.x;
    if (x !== undefined && swipe && !swipe.vertical && !held) {
      held = true;
      onInspect?.();
    }
    onCrosshair(x);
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
    const [finger] = event.touches;
    if (event.touches.length === 1) {
      drawing?.press();
      grip = heldTouch(finger!);
    }
    // The browser's way back: the chart never hears of it.
    if (event.touches.length === 1 && finger!.clientX < BACK_SWIPE) return event.stopPropagation();
    if (!pinching && event.touches.length < 2) return;
    const fingers = chartTouches(container, event.touches);
    if (!pinching && fingers.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    if (!pinching) {
      window.clearTimeout(lifted);
      breakOff();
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
      const least = minSpacing ? minSpacing() / chart.getBarSpace().bar : 0;
      chart.zoomAtCoordinate(Math.max(least, next.width / pair.width), { x: pair.x - pane.left, y: pair.y - pane.top });
    }
    if (next.x !== pair.x) chart.scrollByDistance(next.x - pair.x);
    if (next.height !== pair.height || next.y !== pair.y) {
      const priceAxis = chart.getYAxes({ paneId: "candle_pane" })[0];
      // A mouse or axis drag can change the displayed range between pinches.
      const range = pinchRange ?? priceAxis?.getRange();
      const adjusted = priceAxis && range
        ? priceRangeAt(range, pair.y - pane.top, next.y - pane.top, pane.height,
          Math.max(priceAxis.minSpan(chart.getSymbol()?.pricePrecision ?? 0) * 8, range.realRange * pair.height / next.height), priceAxis)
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
    if (finger && drawing?.holds() && onPrices(finger)) grip = heldTouch(finger);
    if (!swipe || swipe.vertical !== null || !finger || event.touches.length > 1) return;
    const dx = Math.abs(finger.clientX - swipe.x), dy = Math.abs(finger.clientY - swipe.y);
    if (dx + dy < 5 || drawing?.holds()) return;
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
    const finger = event.changedTouches[0];
    if (event.type === "touchcancel" || (finger && !onPrices(finger))) breakOff();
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

/** A touch as it is now: some browsers move the same object along with the finger. */
const heldTouch = ({ identifier, target, clientX, clientY, pageX, pageY }: Touch) => ({ identifier, target, clientX, clientY, pageX, pageY }) as Touch;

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

/**
 * Keep the price under the grabbed point under its new position. The range already includes the pane gaps. `span` and the
 * move are in the axis's own units (a log axis's powers, a percent axis's percents), which `axis` turns into prices.
 */
export function priceRangeAt(range: AxisRange, start: number, end: number, height: number, span: number, axis?: Partial<Pick<YAxis, "realValueToValue">>): AxisRange | null {
  const anchor = range.realTo - (start / height) * range.realRange;
  const realTo = anchor + (end / height) * span;
  const realFrom = realTo - span;
  const price = (real: number) => axis?.realValueToValue?.(real, { range }) ?? real;
  const from = price(realFrom), to = price(realTo);
  if (!drawable({ from, to }, realFrom)) return null;
  return { from, to, range: to - from, realFrom, realTo, realRange: span, displayFrom: from, displayTo: to, displayRange: to - from };
}
