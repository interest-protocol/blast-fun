import { useId } from "react";

import { sparkCoordinates, sparkUp, type SparkPoint } from "./spark-model";
import styles from "./SparkPath.module.css";

/** The drawing box: the line is stretched to the element's size, its stroke stays 1.5 px. */
const W = 100;
const H = 30;

/**
 * A row's price line as plain SVG: green when it ends at or above where it started, red below,
 * over a fading area. Cheap enough for every row of a live list (the canvas chart redraws cost
 * about 130 ms each). Fewer than two points draw nothing.
 */
export function SparkPath({ points, className, label }: Readonly<{ points: readonly SparkPoint[]; className?: string; label?: string }>) {
  const fade = useId();
  if (points.length < 2) return null;
  const line = sparkCoordinates(points, W, H).map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  return <svg aria-hidden={label ? undefined : true} aria-label={label} className={className ? `${styles.spark} ${className}` : styles.spark} data-slot="spark-path" data-trend={sparkUp(points) ? "up" : "down"} preserveAspectRatio="none" role={label ? "img" : undefined} viewBox={`0 0 ${W} ${H}`}>
    <defs><linearGradient id={fade} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".22" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
    <path className={styles.area} d={`${line}L${W} ${H}L0 ${H}Z`} fill={`url(#${fade})`} />
    <path className={styles.line} d={line} />
  </svg>;
}
