"use client";

import { cubicBezier } from "motion";
import { useLayoutEffect, useMemo, useRef } from "react";
import { prefersReducedMotion } from "../../ui-libraries/browser-prefs.ts";
import { motionMode } from "../../ui-libraries/motion-mode.ts";
import { MOTION } from "../motion-tokens.ts";
import { blendPoints, sparkPoints, sparkShape } from "./sparkline-data.ts";

/**
 * Where the line sits, which sets its class and size:
 * - `row`: before the figures in a desktop list row (`lr-spark`, 64 x 24).
 * - `phone-row`: beside the market cap in a phone list row (46 x 16, sized by the row).
 * - `table`: a desktop Trending table cell (96 x 28); `table-s` the narrower one (80 x 24).
 * - `card`: across the foot of a grid card's picture (`gc-sp`), sized by kit.css.
 * - `card-body`: the chart below a grid card’s figures, sized by its wrapper.
 * - `image`: across the foot of a list picture (`.lg-img`), sized by kit.css.
 * - `posts`: a Posts coin chip (`hp-sp`, 64 x 24 from kit.css, hidden on narrow screens).
 * `image` sits inside a picture already hidden from assistive tech; `card` hides itself, since the
 * desktop card's picture also holds its buy and sell buttons.
 */
export type SparkForm = "row" | "phone-row" | "table" | "table-s" | "card" | "card-body" | "image" | "posts";

const FORMS: Readonly<Record<SparkForm, Readonly<{ className: string; width?: number; height?: number; hidden: boolean }>>> = {
  row: { className: "k-spark lr-spark", width: 64, height: 24, hidden: true },
  "phone-row": { className: "k-spark", width: 46, height: 16, hidden: true },
  table: { className: "k-spark", width: 96, height: 28, hidden: true },
  "table-s": { className: "k-spark", width: 80, height: 24, hidden: true },
  card: { className: "k-spark gc-sp", hidden: true },
  "card-body": { className: "k-spark", hidden: true },
  image: { className: "k-spark", hidden: false },
  posts: { className: "k-spark hp-sp", hidden: true },
};

export type SparklineProps = Readonly<{
  /** The prices or market caps over the window, oldest first; two or more. The last is the live figure. */
  values: readonly number[];
  form: SparkForm;
  /** Only compare successive observations of the same live coin and window. */
  series?: string;
  /**
   * The change shown beside the line, which sets its colour so the two never disagree: a +0.1%
   * beside a line that ends lower is still green. Without it the line colours itself, end against start.
   */
  trend?: "up" | "down" | "flat";
}>;

/**
 * A coin's small price line (`k-spark`): muted at rest, green or red as the change beside it (`trend`),
 * else as it ended against where it started, with a soft fill under it. The fills are gradients from `KitDefs`.
 */
export function Sparkline({ values, form, series, trend: shown }: SparklineProps) {
  const points = useMemo(() => sparkPoints(values), [values]);
  const { line, area } = useMemo(() => sparkShape(points), [points]);
  const trend = shown ?? (values.at(-1)! >= values[0]! ? "up" : "down");
  const stroke = useRef<SVGPathElement>(null);
  const fill = useRef<SVGPathElement>(null);
  const tip = useRef<SVGPathElement>(null);
  const last = useRef<Plot>({ series, values, points });

  useLayoutEffect(() => {
    const state = last.current;
    if (state.series === series && state.values.length === values.length && state.values.every((v, i) => v === values[i])) return;
    state.stop?.();
    const from = state.points;
    const moved = series && series === state.series && state.values.at(-1) !== values.at(-1);
    const next: Plot = { series, values, points };
    last.current = next;
    const dot = tip.current;
    // React may skip writing a target equal to the previous target while the DOM is still between them.
    stroke.current?.setAttribute("d", line);
    fill.current?.setAttribute("d", area);
    if (!dot) return;
    dot.setAttribute("opacity", "0");
    if (!moved || document.hidden || prefersReducedMotion() || motionMode() !== "Full") return;

    const lineNode = stroke.current;
    const areaNode = fill.current;
    if (!lineNode || !areaNode) return;
    next.stop = animatePrice(from, points, next, lineNode, areaNode, dot);
  }, [series, values, points, line, area]);

  useLayoutEffect(() => () => {
    last.current.stop?.();
  }, []);
  const { className, width, height, hidden } = FORMS[form];
  return (
    <svg aria-hidden={hidden || undefined} className={className} data-trend={trend} height={height}
      preserveAspectRatio="none" viewBox="0 0 100 30" width={width}>
      {/* kit.css paints the area by trend; the Posts chip's template has no fill of its own. */}
      <path ref={fill} className="ar" d={area} fill={form === "posts" ? undefined : "url(#k-sf)"} />
      <path ref={stroke} className="ln" d={line} />
      {series && <path ref={tip} data-spark-tip="" opacity="0" strokeLinecap="round" strokeWidth="4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
    </svg>
  );
}

/** Match --ease-std for the SVG geometry and the digit strip. */
const ease = cubicBezier(0.23, 1, 0.32, 1);

type Points = ReturnType<typeof sparkPoints>;
type Plot = Pick<SparklineProps, "series" | "values"> & { points: Points; stop?: () => void };

/** Keep the last painted shape so the next price can interrupt the move. */
function animatePrice(from: Points, to: Points, plot: Plot, line: SVGPathElement, area: SVGPathElement, tip: SVGPathElement) {
  const start = performance.now();
  let frame = 0;
  function draw(now: number) {
    const elapsed = Math.max(0, now - start);
    const t = Math.min(1, elapsed / MOTION.smooth);
    plot.points = t === 1 ? to : blendPoints(from, to, ease(t));
    const shape = sparkShape(plot.points);
    line.setAttribute("d", shape.line);
    area.setAttribute("d", shape.area);
    tip.setAttribute("d", `M100 ${plot.points.at(-1)![1]}h0`);
    tip.setAttribute("opacity", String(1 - t ** 3));
    frame = t < 1 ? requestAnimationFrame(draw) : 0;
  }
  draw(start);
  return () => { if (frame) cancelAnimationFrame(frame); };
}
