"use client";

import clsx from "clsx";
import { select } from "d3-selection";
import "d3-transition";
import { zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefCallback, type RefObject } from "react";
import { MinusIcon, PlusIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { shapeFor, SHAPES, type Frame, type Shape } from "./bubble-layout.ts";
import { mapZoom, MAX_ZOOM, MIN_ZOOM, PANS } from "./wallet-map-zoom.ts";
import styles from "./MapStage.module.css";

/**
 * The surface every wallet map is drawn on: its size, zoom and pan, and the words inside the bubbles. Zooming writes
 * to the page directly, so a gesture renders nothing.
 */

/** A gesture ending this close to the fit snaps back to it, so the page scrolls over the map again. */
const SNAP = 0.08;
/** The strong ease-out (`--ease-std`) as a function, for the zoom buttons' transition. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The map's shape in the box it is given: the ref goes on the element whose width the map takes. */
export function useMapShape(): readonly [RefCallback<HTMLElement>, Shape] {
  const phone = usePhoneLayout();
  const [measured, setMeasured] = useState<Shape | null>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  // Measured before the first paint, so the first picture already has its shape.
  useLayoutEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const read = () => { if (element.clientWidth) setMeasured(shapeFor(element.clientWidth, window.innerHeight)); };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, measured ?? (phone ? SHAPES[0] : 1.3)];
}

/** The well a map is drawn into, in its shape. Also what waits for the map, at the same size. */
export function MapWell({ shape, children, ...props }: Readonly<{ shape: Shape }> & ComponentProps<"div">) {
  return <div {...props} className={styles.well} data-shape={shape}>{children}</div>;
}

/** Words smaller than this are not read, so they are not drawn. */
const READABLE = 12;
const LARGEST_WORDS = 26;
const LONGEST_NAME = 18;

/** Writes only what changed: most words keep their size in the map's own units through a zoom, and each write is a layout. */
function set(element: Element, name: string, value: number) {
  const next = value.toFixed(3);
  if (element.getAttribute(name) !== next) element.setAttribute(name, next);
}

/** Sizes the words of one bubble for the zoom: as large as the bubble allows, and gone where they would not be legible. */
function fitLabel(label: SVGGElement, pixels: number) {
  const radius = Number(label.dataset.r) * pixels;
  const share = label.lastElementChild as SVGTextElement;
  const name = label.childElementCount > 1 ? label.firstElementChild as SVGTextElement : null;
  const chars = Number(label.dataset.chars);
  const size = Math.min(LARGEST_WORDS, radius * .62, (1.62 * radius) / (.6 * chars));
  const shown = size >= READABLE;
  label.toggleAttribute("data-shown", shown);
  if (!shown) return;
  const named = name !== null && 1.66 * radius >= .57 * READABLE * Number(name.dataset.chars) && radius >= 32;
  name?.toggleAttribute("data-shown", named);
  set(share, "font-size", size / pixels);
  set(share, "y", (named ? size * .55 : 0) / pixels);
  if (!name || !named) return;
  const small = Math.min(15, Math.max(READABLE, size * .6));
  set(name, "font-size", small / pixels);
  set(name, "y", -(size * .5) / pixels);
}

/** What a bubble says inside itself: whose it is where that fits, and its share. */
export function BubbleLabel({ r, share, name }: Readonly<{ r: number; share: string; name?: string }>) {
  const short = name && name.length > LONGEST_NAME ? name.slice(0, LONGEST_NAME - 1).replace(/\W+$/, "") + "\u2026" : name;
  return <g className={styles.label} data-label="" data-r={r} data-chars={share.length} aria-hidden="true">
    {short ? <text className={styles.name} data-chars={short.length}>{short}</text> : null}
    <text>{share}</text>
  </g>;
}

type StageProps = Readonly<{
  frame: Frame; shape: Shape; label: string;
  /** Kept by the caller, so the zoom survives a visit to a wallet. */
  transform?: RefObject<ZoomTransform>;
  /** Redraw what sits over the map in HTML: it follows the bubbles at its own size. */
  onView?: (transform: ZoomTransform, pixels: number) => void;
  /** True while a finger or the pointer holds the map. */
  onGesture?: (on: boolean) => void;
  defs?: ReactNode;
  /** HTML over the map. */
  over?: ReactNode;
  /** Anything whose change means the words need sizing again. */
  drawn: unknown;
}> & Omit<ComponentProps<"svg">, "children" | "label" | "transform"> & Readonly<{ children: ReactNode; ref?: RefObject<SVGSVGElement | null> }>;

export function MapStage({ frame, shape, label, transform: kept, onView, onGesture, defs, over, drawn, children, className, ref, ...props }: StageProps) {
  const own = useRef<SVGSVGElement>(null);
  const svg = ref ?? own;
  /** The map's width on the page. Kept, because reading it back in the middle of a zoom lays the whole map out twice. */
  const wide = useRef(0);
  const scene = useRef<SVGGElement>(null);
  const first = useRef<ZoomTransform>(zoomIdentity);
  const transform = kept ?? first;
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  /** Where the buttons are taking the zoom, so a second press builds on the first instead of its midpoint. */
  const target = useRef<number | null>(null);

  const draw = useEffectEvent(() => {
    const element = svg.current;
    if (!element) return;
    const pixels = wide.current / frame.width;
    const at = transform.current;
    if (pixels) for (const each of element.querySelectorAll<SVGGElement>("[data-label]")) fitLabel(each, pixels * at.k);
    onView?.(at, pixels);
  });
  useLayoutEffect(() => {
    wide.current ||= svg.current?.clientWidth ?? 0;
    draw();
  }, [drawn, svg]);

  const gesture = useEffectEvent((on: boolean, byUser: boolean) => {
    onGesture?.(on);
    const { k } = transform.current;
    // Only a pinch or wheel that stops near the fit snaps; a button press never does.
    if (!on && byUser && k !== 1 && Math.abs(k - 1) < SNAP) animateTo(zoomIdentity);
  });

  // Zoom and pan as one transform on the scene.
  const { width, height } = frame;
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const behavior = mapZoom({
      frame: { width, height },
      zoomed: () => transform.current.k > PANS,
      onGesture: gesture,
      onZoom: (next) => {
        const scaled = next.k !== transform.current.k;
        transform.current = next;
        scene.current?.setAttribute("transform", next.toString());
        element.toggleAttribute("data-zoomed", next.k > PANS);
        element.toggleAttribute("data-off-fit", Math.abs(next.k - 1) > 0.02);
        // A pan moves the words with their bubbles. Only a zoom changes what fits.
        if (scaled) draw();
        else onPan(next);
      },
    });
    zoomer.current = behavior;
    const selection = select(element).call(behavior);
    if (transform.current !== zoomIdentity) selection.call(behavior.transform, transform.current);
    const observer = new ResizeObserver(() => {
      wide.current = element.clientWidth;
      draw();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      selection.interrupt().on(".zoom", null);
    };
  }, [svg, transform, width, height]);
  const onPan = useEffectEvent((next: ZoomTransform) => onView?.(next, wide.current / frame.width));

  // The buttons, Fit and double-click glide like a pinch does (instant with reduced motion).
  function animateTo(next: ZoomTransform | number) {
    const behavior = zoomer.current;
    if (!svg.current || !behavior) return;
    const selection = select(svg.current);
    if (reducedMotion()) {
      if (typeof next === "number") selection.call(behavior.scaleTo, next);
      else selection.call(behavior.transform, next);
      target.current = null;
      return;
    }
    const goal = typeof next === "number" ? next : next.k;
    target.current = goal;
    const glide = selection.transition().duration(T3).ease(easeOut);
    // A newer press interrupts this glide and owns the target from then on.
    glide.on("end interrupt", () => { if (target.current === goal) target.current = null; });
    if (typeof next === "number") glide.call(behavior.scaleTo, next);
    else glide.call(behavior.transform, next);
  }
  const zoomBy = (factor: number) =>
    animateTo(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (target.current ?? transform.current.k) * factor)));
  const fit = () => animateTo(zoomIdentity);

  return <MapWell shape={shape} data-map="">
    <svg {...props} ref={svg} className={clsx(styles.map, className)} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} onDoubleClick={fit}>
      {defs ? <defs>{defs}</defs> : null}
      <g ref={scene}>{children}</g>
    </svg>
    {over}
    {/* Fit comes first, so appearing once zoomed it does not move Zoom in and out. */}
    <div className={styles.zoom}>
      <IconButton className={styles.fit} aria-label="Fit the map" onClick={fit}><ReplayIcon /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => zoomBy(1.6)} steps><PlusIcon /></IconButton>
      <IconButton aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)} steps><MinusIcon /></IconButton>
    </div>
  </MapWell>;
}
