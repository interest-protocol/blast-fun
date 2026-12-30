import { trackpadGestures, wheelAction, wheelPixels } from "./tradingview-model.ts";

type WheelControls = {
  pan: (pixels: number) => void;
  /** A null clientX keeps the right edge in place. */
  zoom: (pixels: number, clientX: number | null) => void;
  capture?: boolean;
  accepts?: (event: Event) => boolean;
};

/** Safari reports a trackpad pinch as successive scales instead of Ctrl + wheel. */
type Gesture = Event & { scale: number; clientX: number };

export function bindChartWheel(node: HTMLElement, { pan, zoom, capture = false, accepts }: WheelControls) {
  function wheel(event: WheelEvent) {
    if (accepts && !accepts(event)) return;
    // Stop the inner KLineCharts listener from applying a second zoom.
    if (capture) event.stopPropagation();
    event.preventDefault();
    const action = wheelAction(event);
    if (action === "pan") return pan(wheelPixels(event.deltaX, event.deltaMode));
    const pixels = wheelPixels(event.deltaY, event.deltaMode);
    if (action === "pointerZoom") return zoom(pixels, event.clientX);
    // Keep fine trackpad steps proportional and a full wheel notch near a 10% change.
    zoom(Math.max(-50, Math.min(50, pixels / 2)), null);
  }
  let pinch = 1;
  function start(event: Event) {
    if (accepts && !accepts(event)) return;
    event.preventDefault();
    pinch = (event as Gesture).scale;
  }
  function change(event: Event) {
    if (accepts && !accepts(event)) return;
    event.preventDefault();
    const { scale, clientX } = event as Gesture;
    if (scale > 0 && pinch > 0) zoom(Math.log(pinch / scale) / .002, clientX);
    pinch = scale;
  }
  node.addEventListener("wheel", wheel, { capture, passive: false });
  if (trackpadGestures(window, navigator)) {
    node.addEventListener("gesturestart", start, { passive: false });
    node.addEventListener("gesturechange", change, { passive: false });
  }
  return () => {
    node.removeEventListener("wheel", wheel, capture);
    node.removeEventListener("gesturestart", start);
    node.removeEventListener("gesturechange", change);
  };
}

// A native time-axis drag only needs its temporary spacing limit removed at the end.
type Drag = ((dx: number, dy: number, priceTravel: number | null, event: MouseEvent) => void) | { end: () => void };

/** A sideways drag that goes this far up or down takes the prices along from there. */
const TURN_PX = 24;

/** Measure from the press, including the travel before both libraries cancel a click at five pixels. */
export function bindChartMouse(node: HTMLElement, begin: (event: MouseEvent) => Drag | undefined, reset: (event: MouseEvent) => void) {
  let drag: Drag | undefined;
  let x = 0, y = 0;
  let moving = false;
  /** The vertical distance at which prices start to follow. */
  let turn: number | null = null;
  // Touchscreen laptops also send mouse events after a tap.
  let touch = false;
  function pointer(event: PointerEvent) { touch = event.pointerType === "touch"; }
  function doubleClick(event: MouseEvent) { if (!touch) reset(event); }
  function end(event?: Event) {
    if (event instanceof MouseEvent && event.button !== 0) return;
    if (typeof drag === "object") drag.end();
    drag = undefined;
    window.removeEventListener("mousemove", move, true);
    window.removeEventListener("mouseup", end, true);
    window.removeEventListener("blur", blur);
  }
  /** Both libraries listen for release on the document root. Clear a press lost outside the window. */
  function release(clientX: number, clientY: number) {
    end();
    document.documentElement.dispatchEvent(new MouseEvent("mouseup", { clientX, clientY }));
  }
  function blur() { release(x, y); }
  function move(event: MouseEvent) {
    if (!(event.buttons & 1)) return release(event.clientX, event.clientY);
    const dx = event.clientX - x, dy = event.clientY - y;
    if (!moving) {
      if (Math.abs(dx) + Math.abs(dy) < 5) return;
      moving = true;
      if (Math.abs(dy) >= Math.abs(dx) / 2) turn = 0;
    }
    if (turn === null && Math.abs(dy) >= TURN_PX) turn = dy;
    if (typeof drag === "function") drag(dx, dy, turn === null ? null : dy - turn, event);
  }
  function down(event: MouseEvent) {
    if (touch || event.button !== 0) return;
    end();
    drag = begin(event);
    if (!drag) return;
    x = event.clientX;
    y = event.clientY;
    moving = false;
    turn = null;
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", end, true);
    if (typeof drag === "object") window.addEventListener("blur", blur);
  }
  node.addEventListener("pointerdown", pointer, true);
  node.addEventListener("mousedown", down, true);
  node.addEventListener("dblclick", doubleClick);
  return () => {
    end();
    node.removeEventListener("pointerdown", pointer, true);
    node.removeEventListener("mousedown", down, true);
    node.removeEventListener("dblclick", doubleClick);
  };
}
