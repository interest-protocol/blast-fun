"use client";

import clsx from "clsx";
import { select } from "d3-selection";
import "d3-transition";
import { zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefCallback, type RefObject } from "react";
import { MinusIcon, PlusIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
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
/** This far from the fit, the button back to it shows. */
const OFF_FIT = 0.02;
/** How much a drawing is scaled before it is drawn again. */
const SOFT = 2;
/** Rounding, in px, that is no move past the map's edge. */
const EDGE = 0.01;
const inPixels = ({ x, y, k }: ZoomTransform, pixels: number) => zoomIdentity.translate(x * pixels, y * pixels).scale(k);
/** The strong ease-out (`--ease-std`) as a function, for the zoom buttons' transition. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The map's shape in the box it is given: the ref goes on the element whose width the map takes. `measured` turns true
 * before the first paint. A map of two hundred bubbles waits for it behind an empty well,
 * or they would all be drawn twice. The server cannot measure, so it draws the guess. */
export function useMapShape(): Readonly<{ box: RefCallback<HTMLElement>; shape: Shape; measured: boolean; wide: RefObject<number> }> {
  const phone = usePhoneLayout();
  const hydrated = useHydrated();
  const guess: Shape = phone ? SHAPES[0] : 1.3;
  const [measured, setMeasured] = useState<Shape | null>(null);
  const wide = useRef(0);
  const box = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    wide.current = element.clientWidth;
    const read = () => setMeasured(before => element.clientWidth ? shapeFor(element.clientWidth, window.innerHeight) : before ?? guess);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [guess]);
  return { box, shape: measured ?? guess, measured: measured !== null || !hydrated, wide };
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
  /** The map's width on the page, from `useMapShape`. Kept, because reading it back lays the whole map out once more. */
  wide: RefObject<number>;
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

export function MapStage({ frame, shape, wide, label, transform: kept, onView, onGesture, defs, over, drawn, children, className, ref, ...props }: StageProps) {
  const own = useRef<SVGSVGElement>(null);
  const svg = ref ?? own;
  const box = useRef<HTMLDivElement>(null);
  /** What a gesture moves. Not the map itself: a style written there is worked out again for every bubble in it. */
  const picture = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const scene = useRef<SVGGElement>(null);
  const first = useRef<ZoomTransform>(zoomIdentity);
  const transform = kept ?? first;
  /** The zoom the map was last drawn at. While a gesture runs, that drawing is moved and scaled as one picture. */
  const drawnAt = useRef<ZoomTransform>(zoomIdentity);
  const drawnWide = useRef(0);
  /** The frame the gesture was last told about. */
  const fitted = useRef<Frame>({ width: 0, height: 0 });
  /** Whether a finger or the pointer holds the map. */
  const held = useRef(false);
  const zoomer = useRef<ZoomBehavior<HTMLDivElement, unknown> | null>(null);
  /** Where the buttons are taking the zoom, so a second press builds on the first instead of its midpoint. */
  const target = useRef<number | null>(null);
  const { width, height } = frame;

  /** Draws the map sharp at the zoom it has, and sizes its words for it. */
  const draw = useEffectEvent(() => {
    const element = svg.current;
    if (!element || !picture.current || !box.current) return;
    // The first drawing comes before the caller's own element is measured.
    wide.current ||= box.current.clientWidth;
    const pixels = wide.current / width;
    const at = transform.current;
    drawnAt.current = at;
    drawnWide.current = wide.current;
    buttons.current?.toggleAttribute("data-off-fit", Math.abs(at.k - 1) > OFF_FIT);
    scene.current?.setAttribute("transform", at.toString());
    element.toggleAttribute("data-zoomed", at.k > PANS);
    picture.current.style.transform = "";
    picture.current.removeAttribute("data-moving");
    if (pixels) for (const each of element.querySelectorAll<SVGGElement>("[data-label]")) fitLabel(each, pixels * at.k);
    onView?.(at, pixels);
  });
  // A new frame changes the pixels in a unit, so the words need sizing again even around the same bubbles.
  useLayoutEffect(() => draw(), [drawn, width, height]);

  /** Follows a gesture with the picture already drawn: the browser moves it without painting two hundred bubbles again. */
  const move = useEffectEvent((next: ZoomTransform) => {
    const element = picture.current;
    if (!element) return;
    transform.current = next;
    buttons.current?.toggleAttribute("data-off-fit", Math.abs(next.k - 1) > OFF_FIT);
    const from = drawnAt.current;
    const grown = next.k / from.k;
    // Past this the picture would look soft, so a long zoom is drawn again on its way.
    if (grown > SOFT || grown < 1 / SOFT) return draw();
    const pixels = wide.current / width;
    element.setAttribute("data-moving", "");
    element.style.transform = `translate(${(next.x - from.x * grown) * pixels}px, ${(next.y - from.y * grown) * pixels}px) scale(${grown})`;
    onView?.(next, pixels);
  });

  const gesture = useEffectEvent((on: boolean, byUser: boolean) => {
    onGesture?.(on);
    if (on) return;
    if (transform.current !== drawnAt.current) draw();
    const { k } = transform.current;
    // Only a pinch or wheel that stops near the fit snaps; a button press never does.
    if (byUser && k !== 1 && Math.abs(k - 1) < SNAP) animateTo(zoomIdentity);
  });

  /** The gesture counts in page pixels, the map in its own units. */
  const pixelsPerUnit = useEffectEvent(() => wide.current / width || 1);

  /** Tells the gesture how large the map is, and brings back what a smaller one would leave outside it. */
  const fitBox = useEffectEvent(() => {
    const behavior = zoomer.current;
    if (!box.current || !behavior) return;
    const pixels = pixelsPerUnit();
    const size: [[number, number], [number, number]] = [[0, 0], [width * pixels, height * pixels]];
    behavior.extent(size).translateExtent(size);
    const at = inPixels(transform.current, pixels);
    const inside = behavior.constrain()(at, size, size);
    if (Math.abs(inside.x - at.x) > EDGE || Math.abs(inside.y - at.y) > EDGE) {
      transform.current = zoomIdentity.translate(inside.x / pixels, inside.y / pixels).scale(inside.k);
    }
    select(box.current).property("__zoom", inPixels(transform.current, pixels));
    fitted.current = { width, height };
  });

  /** A new width or frame. A gesture counts from where it began, so it waits for the gesture's end. */
  const resize = useEffectEvent(() => {
    const element = box.current;
    if (held.current || !element || !zoomer.current) return;
    const same = drawnWide.current === element.clientWidth && fitted.current.width === width && fitted.current.height === height;
    if (same) return;
    wide.current = element.clientWidth;
    fitBox();
    draw();
  });

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const behavior = mapZoom({
      zoomed: () => transform.current.k > PANS,
      onGesture: (on, byUser) => {
        held.current = on;
        if (!on) resize();
        gesture(on, byUser);
      },
      onZoom: ({ x, y, k }) => {
        const pixels = pixelsPerUnit();
        move(k === 1 && !x && !y ? zoomIdentity : zoomIdentity.translate(x / pixels, y / pixels).scale(k));
      },
    });
    zoomer.current = behavior;
    const selection = select(element).call(behavior);
    fitBox();
    if (transform.current !== drawnAt.current) draw();
    const observer = new ResizeObserver(() => resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      held.current = false;
      selection.interrupt().on(".zoom", null);
    };
  }, [transform, wide]);
  useLayoutEffect(() => resize(), [width, height]);

  // The buttons, Fit and double-click glide like a pinch does (instant with reduced motion).
  function animateTo(next: ZoomTransform | number) {
    const behavior = zoomer.current;
    if (!box.current || !behavior) return;
    const selection = select<HTMLDivElement, unknown>(box.current);
    if (reducedMotion()) {
      if (typeof next === "number") selection.call(behavior.scaleTo, next);
      else selection.call(behavior.transform, next);
      target.current = null;
      return;
    }
    const goal = typeof next === "number" ? next : next.k;
    target.current = goal;
    // A finger landing on the way in already pans: the browser reads this when it lands.
    if (goal > PANS) svg.current?.setAttribute("data-zoomed", "");
    const glide = selection.transition().duration(T3).ease(easeOut);
    // A newer press interrupts this glide and owns the target from then on.
    glide.on("end interrupt cancel", () => { if (target.current === goal) target.current = null; });
    if (typeof next === "number") glide.call(behavior.scaleTo, next);
    else glide.call(behavior.transform, next);
  }
  const zoomBy = (factor: number) =>
    animateTo(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (target.current ?? transform.current.k) * factor)));
  const fit = () => animateTo(zoomIdentity);

  return <MapWell shape={shape} data-map="">
    <div ref={box} className={styles.view}>
      <div ref={picture} className={styles.picture}>
        <svg {...props} ref={svg} className={clsx(styles.map, className)} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} onDoubleClick={fit}>
          {defs ? <defs>{defs}</defs> : null}
          <g ref={scene}>{children}</g>
        </svg>
      </div>
    </div>
    {over}
    {/* Fit comes first, so appearing once zoomed it does not move Zoom in and out. */}
    <div ref={buttons} className={styles.zoom}>
      <IconButton className={styles.fit} aria-label="Fit the map" onClick={fit}><ReplayIcon /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => zoomBy(1.6)} steps><PlusIcon /></IconButton>
      <IconButton aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)} steps><MinusIcon /></IconButton>
    </div>
  </MapWell>;
}
