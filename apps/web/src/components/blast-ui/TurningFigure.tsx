"use client";

import NumberFlow, { useIsSupported } from "@number-flow/react";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";
import { useStyleNonce } from "#web/components/ui-libraries/style-nonce.tsx";
import { EASE_OUT, T2, T3 } from "./motion-tokens.ts";
import type { RollingFigureProps } from "./RollingFigure.tsx";
import { FIGURE_LOCALE, type figureParts } from "./rolling-figure-parts.ts";
import styles from "./RollingFigure.module.css";

const ROLL = { duration: T3, easing: EASE_OUT };
const FADE = { duration: T2, easing: EASE_OUT };
/** A change this soon after the last shows at once: digits that turn all the time cannot be read, and each turn costs a phone. */
const SETTLES_MS = 1_000;

/** The figure once NumberFlow is here. */
export function TurningFigure({ text, amount, cause, parts }: RollingFigureProps & Readonly<{ parts: NonNullable<ReturnType<typeof figureParts>> }>) {
  const supported = useIsSupported();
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

  if (!supported) return <span className={styles.figure}>{text}</span>;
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
