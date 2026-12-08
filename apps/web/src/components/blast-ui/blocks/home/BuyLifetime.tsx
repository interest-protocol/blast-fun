"use client";

import { useLayoutEffect, useRef, useState, type FocusEvent } from "react";

import { useReducedMotion } from "../../use-shell-prefs";
import { BUY_TICKER_MS } from "./buy-ticker";
import styles from "./BuyLifetime.module.css";

/** A keyboard user on the trade link can finish reading or follow it after the timer fills. */
export function useFocusedBuy<Buy>(buy: Buy | null) {
  const [focused, setFocused] = useState<Buy | null>(null);
  return {
    current: focused ?? buy,
    onFocus: (event: FocusEvent<HTMLAnchorElement>) => {
      if (event.currentTarget.matches(":focus-visible")) setFocused(buy);
    },
    onBlur: () => setFocused(null),
  };
}

export function BuyLifetime({ expiresAt }: Readonly<{ expiresAt?: number }>) {
  const track = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const line = track.current;
    if (!line || expiresAt === undefined || reduced) return;
    const progress = line.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
      duration: BUY_TICKER_MS,
      fill: "both",
    });
    progress.currentTime = Math.max(0, BUY_TICKER_MS - (expiresAt - Date.now()));
    return () => progress.cancel();
  }, [expiresAt, reduced]);

  return expiresAt === undefined || reduced ? null : <span aria-hidden="true" className={styles.progress} data-buy-lifetime="" ref={track} />;
}
