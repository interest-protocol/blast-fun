import type { Frame } from "./bubble-layout.ts";
import { zoom as d3Zoom, type ZoomBehavior, type ZoomTransform } from "d3-zoom";

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 6;
/** Zoomed in enough that one finger pans the map instead of scrolling the page. */
export const PANS = 1.05;

/** Leave a way to pan if a large wallet fills the zoomed viewport. */
export function canPullWallet(target: EventTarget | null) {
  const wallet = target instanceof Element ? target.closest<SVGGraphicsElement>("[data-wallet]") : null;
  const svg = wallet?.ownerSVGElement;
  return Boolean(wallet && svg && (!svg.hasAttribute("data-zoomed")
    || wallet.getBoundingClientRect().width < svg.getBoundingClientRect().width));
}

/**
 * Zoom and pan for the map. The wheel zooms only with Ctrl or Cmd (a trackpad pinch sends Ctrl), so
 * the page still scrolls over it; one finger pans only once zoomed in, so a phone sheet still scrolls.
 */
export function mapZoom({ frame, zoomed, onGesture, onZoom }: Readonly<{
  frame: Frame;
  /** `byUser` is false for the buttons' own transitions, which have no pointer or wheel behind them. */
  zoomed: () => boolean; onGesture: (on: boolean, byUser: boolean) => void; onZoom: (transform: ZoomTransform) => void;
}>): ZoomBehavior<SVGSVGElement, unknown> {
  return d3Zoom<SVGSVGElement, unknown>().scaleExtent([MIN_ZOOM, MAX_ZOOM]).extent([[0, 0], [frame.width, frame.height]]).translateExtent([[0, 0], [frame.width, frame.height]])
    .filter((event: MouseEvent & TouchEvent & WheelEvent) => {
      if (event.type === "dblclick") return false; // the map's own double-click resets instead
      if (event.type === "wheel") return event.ctrlKey || event.metaKey;
      if (event.type.startsWith("touch") && event.touches.length > 1) return true;
      if (canPullWallet(event.target)) return false;
      if (event.type.startsWith("touch")) return zoomed();
      return !event.button;
    })
    .on("start", (event: { sourceEvent: unknown }) => onGesture(true, event.sourceEvent != null))
    .on("end", (event: { sourceEvent: unknown }) => onGesture(false, event.sourceEvent != null))
    .on("zoom", (event: { transform: ZoomTransform }) => onZoom(event.transform));
}
