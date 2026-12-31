"use client";

import NumberFlow, { useIsSupported } from "@number-flow/react";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";
import { useMotionMode } from "#web/components/ui-libraries/motion-mode.ts";
import { useStyleNonce } from "#web/components/ui-libraries/style-nonce.tsx";
import { EASE_OUT, T2, T3 } from "./motion-tokens.ts";
import { FIGURE_LOCALE, figureParts } from "./rolling-figure-parts.ts";
import styles from "./RollingFigure.module.css";
import { useReducedMotion } from "./use-shell-prefs.ts";

const ROLL = { duration: T3, easing: EASE_OUT };
const FADE = { duration: T2, easing: EASE_OUT };
/** A change this soon after the last shows at once: digits that turn all the time cannot be read, and each turn costs a phone. */
const SETTLES_MS = 1_000;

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
 * small figures do. The server, and a reader with Animations below Full, reduced motion or an older browser, gets the
 * same text with no motion.
 */
export function RollingFigure(props: RollingFigureProps) {
  const supported = useIsSupported();
  const full = useMotionMode() === "Full";
  const reduced = useReducedMotion();
  const parts = useMemo(() => figureParts(props.text), [props.text]);
  if (!parts || !supported || !full || reduced || props.cause === null) return <span className={styles.figure}>{props.text}</span>;
  return <Turning {...props} parts={parts} />;
}

/** A wallet total in dollars, as written: it turns with every new value. `of`: the whole total, when `text` is only its dollars or its cents. */
export function RollingTotal({ text, of = text }: Readonly<{ text: string; of?: string }>) {
  return <RollingFigure amount={Number(of.replace(/[$,]/g, "")) || 0} cause={text} text={text} />;
}

function Turning({ text, amount, cause, parts }: RollingFigureProps & Readonly<{ parts: NonNullable<ReturnType<typeof figureParts>> }>) {
  const nonce = useStyleNonce();
  const box = useRef<HTMLSpanElement>(null);
  const [covered, setCovered] = useState(false);
  // The change that has stood for a second, by its number; none has when the page opens.
  const [settled, setSettled] = useState(-1);
  const [seen, setSeen] = useState({ text, amount, cause, change: 0, turns: false, soon: false, trend: 0 });
  const { change } = seen;
  if (seen.text !== text || seen.cause !== cause) {
    const moved = seen.cause !== cause, soon = moved ? settled !== change : seen.soon;
    setSeen({ text, amount, cause, change: change + (moved ? 1 : 0), turns: moved && !soon, soon, trend: Math.sign(amount - seen.amount) });
  }
  useEffect(() => {
    const timer = setTimeout(() => setSettled(change), SETTLES_MS);
    return () => clearTimeout(timer);
  }, [change]);

  useEffect(() => {
    const sync = () => setCovered(box.current !== null && behindModal(box.current));
    sync();
    document.addEventListener(modalFocusChange, sync);
    return () => document.removeEventListener(modalFocusChange, sync);
  }, []);

  // The first quick change ends the turn before it; the last one leaves the same text to NumberFlow.
  if (seen.soon && settled !== change) return <span className={styles.figure} data-rolling-figure="" ref={box}>{text}</span>;
  // NumberFlow draws in a shadow root and names itself an image. The words stay on the page for a screen reader and for find.
  return <span className={clsx(styles.figure, styles.turning)} data-rolling-figure="" ref={box}>
    <span className="vh">{text}</span>
    <NumberFlow
      aria-hidden="true"
      animated={seen.turns && !covered}
      format={parts.format}
      locales={FIGURE_LOCALE}
      nonce={nonce}
      opacityTiming={FADE}
      prefix={parts.prefix}
      suffix={parts.suffix}
      transformTiming={ROLL}
      trend={seen.trend}
      value={parts.value}
    />
  </span>;
}
