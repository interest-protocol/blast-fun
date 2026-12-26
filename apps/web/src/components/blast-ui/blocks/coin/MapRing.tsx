import clsx from "clsx";
import { Fragment } from "react";
import { GLOSS } from "./map-drawing.ts";
import { SERIES, seriesTone } from "./map-series.ts";
import styles from "./MapRing.module.css";

type Tones = readonly (readonly [name: string, className: string | undefined])[];
/** The map's own: each group's hue, the smaller groups, and a wallet in no group. */
const ON_THE_MAP: Tones = [...SERIES, "rest", "none"].map(name => [name, seriesTone] as const);

/** The body of a bubble in each colour, a tint lit from the upper left, and its glow (`<id>-<name>-glow`). The browser paints
 * a gradient once, where a blur would repaint with everything that moves. */
export function Bodies({ id, tones = ON_THE_MAP }: Readonly<{ id: string; tones?: Tones }>) {
  return <>{tones.map(([name, tone]) => <Fragment key={name}>
    <radialGradient id={`${id}-${name}`} fx=".34" fy=".26" className={clsx(styles.body, tone)} data-series={name}>
      <stop offset="0" className={styles.near} />
      <stop offset=".6" className={styles.mid} />
      <stop offset="1" className={styles.far} />
    </radialGradient>
    <radialGradient id={`${id}-${name}-glow`} className={clsx(styles.body, tone)} data-series={name}>
      <stop offset=".72" className={styles.glowNear} />
      <stop offset=".84" className={styles.glowMid} />
      <stop offset="1" className={styles.glowFar} />
    </radialGradient>
  </Fragment>)}</>;
}

/** How far a glow reaches, in the bubble's own radius. */
const REACH = 1.36;

/** The light a group's ring throws, under the bubble. `fill` is a glow of `Bodies`. */
export function Glow({ x = 0, y = 0, r, fill }: Readonly<{ x?: number; y?: number; r: number; fill: string }>) {
  return <circle cx={x} cy={y} r={r * REACH} fill={`url(#${fill}-glow)`} className={styles.ring} aria-hidden="true" />;
}

/** The light on a bubble, kept for the largest group. */
export function Gloss({ x = 0, y = 0, r }: Readonly<{ x?: number; y?: number; r: number }>) {
  return <path className={styles.gloss} transform={`translate(${x} ${y}) scale(${r})`} aria-hidden="true" d={GLOSS} />;
}

/** What a bubble's body is painted over, the same place and size. */
export function Back(props: Readonly<{ cx?: number; cy?: number; r: number }>) {
  return <circle {...props} className={styles.back} aria-hidden="true" />;
}

/** A wallet's ring in its own colour. With `kept` it starts at 12 o'clock and empties as the group sells.
 * Without it nothing is known about sales, so a thin outline stands in: a full ring means nothing was sold. */
export function Ring({ x, y, r, kept, width }: Readonly<{
  x: number; y: number; r: number; kept?: number | null; width?: number;
}>) {
  if (kept == null) return <g className={styles.ring} aria-hidden="true">
    <circle cx={x} cy={y} r={r} fill="none" className={styles.outline} />
  </g>;
  const stroke = width ?? Math.max(.28, r * .13);
  const line = r - stroke / 2;
  // Round ends reach half the stroke past each end of the arc.
  const ends = (stroke / (2 * Math.PI * line)) * 100;
  const circle = { cx: x, cy: y, r: line, strokeWidth: stroke, fill: "none" } as const;
  return <g className={styles.ring} aria-hidden="true">
    <circle {...circle} className={styles.track} />
    {kept > 0 ? <circle {...circle} className={styles.arc} pathLength={100} transform={`rotate(-90 ${x} ${y})`}
      strokeDasharray={kept < 100 ? `${Math.max(0, kept - ends)} 100` : undefined} /> : null}
  </g>;
}

/** A group's colour beside its name, so the list explains the map. Its Sold figure stands in the row. */
export function RingMark({ series }: Readonly<{ series: string }>) {
  return <span className={[styles.mark, styles.series].join(" ")} data-series={series} aria-hidden="true" />;
}

/** What the lit part of a ring means, drawn as one. */
export function RingKey() {
  return <svg className={styles.keyRing} viewBox="0 0 16 16" aria-hidden="true"><Ring x={8} y={8} r={8} width={2.75} kept={65} /></svg>;
}
