"use client";

import { useEffect, useMemo } from "react";

import { useMotionMode } from "#web/components/ui-libraries/motion-mode.ts";
import { idleCode } from "./idle-code.ts";
import { onDemand } from "./on-demand.ts";
import { figureParts } from "./rolling-figure-parts.ts";
import styles from "./RollingFigure.module.css";
import { useReducedMotion } from "./use-shell-prefs.ts";

/**
 * NumberFlow registers CSS properties as it starts, which restyles the whole page once. A figure turns only when it changes,
 * so that waits until the page has settled, and never happens on a page without one.
 */
const turningFigure = onDemand(() => import("./TurningFigure.tsx").then(({ TurningFigure }) => TurningFigure));

export type RollingFigureProps = Readonly<{
  /** The figure as the page writes it: "$84.2K". */
  text: string;
  /** What the text stands for, so its digits turn up for a rise and down for a fall ("$999K" to "$1.01M" is a rise). */
  amount: number;
  /** What moved it: a trade's id, or the figure itself. The digits turn only with a new one; null never turns. */
  cause: string | null;
}>;

/**
 * A page's one big figure, whose digits turn when it changes (NumberFlow; Jose, 2026-12-28, for the coin page's market
 * cap and price and the wallet's total). While it changes faster than once a second it changes at once, as lists and
 * small figures do. The server, a page still opening, and a reader with Animations below Full, reduced motion or an older browser, gets the
 * same text with no motion.
 */
export function RollingFigure(props: RollingFigureProps) {
  const { code: TurningFigure } = turningFigure.useCode();
  const full = useMotionMode() === "Full";
  const reduced = useReducedMotion();
  const parts = useMemo(() => figureParts(props.text), [props.text]);
  const turns = parts !== null && full && !reduced && props.cause !== null;
  // Asked for again with each change until it is here: a download can fail, and a slow connection can get better.
  const wanted = turns && !TurningFigure;
  useEffect(() => wanted ? idleCode(turningFigure.load) : undefined, [wanted, props.cause]);
  if (!turns || !TurningFigure) return <span className={styles.figure}>{props.text}</span>;
  return <TurningFigure {...props} parts={parts} />;
}

/** A wallet total in dollars, as written: it turns with every new value. `of`: the whole total, when `text` is only its dollars or its cents. */
export function RollingTotal({ text, of = text }: Readonly<{ text: string; of?: string }>) {
  return <RollingFigure amount={Number(of.replace(/[$,]/g, "")) || 0} cause={text} text={text} />;
}
