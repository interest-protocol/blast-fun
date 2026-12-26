"use client";

import clsx from "clsx";
import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";
import styles from "./RangeSlider.module.css";

/**
 * A native range input with the kit's track: ink fill up to the thumb, 44px tall hit area, visible focus.
 * The fill is set through the CSSOM after mount (a server style attribute would be dropped by the CSP).
 */
export function RangeSlider({ className, value, min = 0, max = 100, ...props }: Readonly<Omit<ComponentPropsWithoutRef<"input">, "type" | "value" | "min" | "max"> & { value: number; min?: number; max?: number }>) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.style.setProperty("--fill", ((value - min) / Math.max(1, max - min)) * 100 + "%");
  }, [value, min, max]);
  return <input {...props} ref={input} type="range" min={min} max={max} value={value} className={clsx(styles.range, className)} />;
}
