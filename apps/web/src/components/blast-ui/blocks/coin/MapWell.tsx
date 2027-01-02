"use client";

import { useCallback, useRef, useState, type ComponentProps, type RefCallback, type RefObject } from "react";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { shapeFor, SHAPES, type Shape } from "./map-shape.ts";
import styles from "./MapStage.module.css";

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
