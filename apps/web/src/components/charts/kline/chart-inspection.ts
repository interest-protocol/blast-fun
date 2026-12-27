import { createContext, useCallback, useRef, type DOMAttributes } from "react";
import { desktopChartInput } from "../use-mobile-chart-layout.ts";

export const ChartTouchInspection = createContext<(() => void) | null>(null);

/** Manual chart navigation wins over automatic entry choices. */
export function useChartInspection() {
  const inspectedRef = useRef(false);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const gestures: DOMAttributes<HTMLDivElement> = {
    onWheelCapture(event) {
      if (!desktopChartInput() && event.target instanceof Element && event.target.closest("[data-kline-plot]")) inspectedRef.current = true;
    },
    onTouchStartCapture(event) {
      if (event.touches.length < 2 || !(event.target instanceof Element)) return;
      const plot = event.target.closest("[data-kline-plot]");
      const fingers = Array.from(event.touches).filter(touch => touch.target instanceof Node && plot?.contains(touch.target));
      if (fingers.length >= 2) inspectedRef.current = true;
    },
    onPointerDownCapture(event) {
      if (!(event.target instanceof Element) || !event.target.closest("[data-kline-plot]")) return;
      if (event.pointerType === "mouse") inspectedRef.current = true;
      else gesture.current = { x: event.clientX, y: event.clientY };
    },
    onPointerMoveCapture(event) {
      const start = gesture.current;
      if (!start) return;
      const dx = Math.abs(event.clientX - start.x);
      const dy = Math.abs(event.clientY - start.y);
      if (Math.max(dx, dy) < 8) return;
      if (dx > dy) inspectedRef.current = true;
      else gesture.current = null;
    },
    onPointerUpCapture() { gesture.current = null; },
    onPointerCancelCapture() { gesture.current = null; },
    onKeyDownCapture(event) { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) && event.target instanceof Element && event.target.closest("[data-kline-plot]")) inspectedRef.current = true; },
  };
  const inspectTouch = useCallback(() => { inspectedRef.current = true; }, []);
  return { inspectedRef, gestures, inspectTouch };
}
