"use client";

import { useLayoutEffect, useRef, useState, type FocusEvent } from "react";

import { behindModal, modalFocusChange } from "#web/components/ui-libraries/modal-focus.ts";
import { useReducedMotion } from "../../use-shell-prefs";
import { BUY_TICKER_MS } from "./buy-ticker";
import styles from "./BuyLifetime.module.css";

/** A keyboard user on the trade link can finish reading or follow it after the timer fills. */
/**
 * Keeps the pill a keyboard user is reading on screen while trades keep arriving: the focused buy is
 * pinned until focus leaves.
 *
 * `pinnedWhile` is anything that makes the pinned copy wrong rather than merely old -- the tape's
 * naming state, which changes when the trader switches names off in another tab, when a trader on
 * screen goes private, and when a name lapses and is re-read. The pin is a snapshot, so a name in it
 * would otherwise stay readable after the names themselves had moved on. Letting go of the pin shows
 * the live buy instead, which may be a newer trade; that is the lesser of the two, because the trader
 * has just acted on this very tape and a name that is no longer true is the worse thing to leave up.
 *
 * Only the trade is pinned, never its figures: while it is still the live one the pin follows it, and `settle` gives a
 * trade a newer one has replaced the amount it settled at.
 */
export function useFocusedBuy<Buy extends Readonly<{ id: string }>>(buy: Buy | null, pinnedWhile?: unknown, settle?: (pinned: Buy) => Buy) {
  const [focused, setFocused] = useState<Buy | null>(null);
  // Adjusted during render rather than in an effect: React re-runs this component before anything is
  // painted, so the pill never shows a frame of the stale name, and no cascading render is queued.
  const [pinnedFor, setPinnedFor] = useState(pinnedWhile);
  if (pinnedFor !== pinnedWhile) {
    setPinnedFor(pinnedWhile);
    setFocused(null);
  } else if (focused && focused !== buy && focused.id === buy?.id) {
    setFocused(buy);
  }
  return {
    current: focused ? settle?.(focused) ?? focused : buy,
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
    let progress: Animation | undefined;
    function sync() {
      progress?.cancel();
      if (!line || expiresAt === undefined || behindModal(line)) return;
      progress = line.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
        duration: BUY_TICKER_MS,
        fill: "both",
      });
      progress.currentTime = Math.max(0, BUY_TICKER_MS - (expiresAt - Date.now()));
    }
    sync();
    document.addEventListener(modalFocusChange, sync);
    return () => {
      document.removeEventListener(modalFocusChange, sync);
      progress?.cancel();
    };
  }, [expiresAt, reduced]);

  return expiresAt === undefined || reduced ? null : <span aria-hidden="true" className={styles.progress} data-buy-lifetime="" ref={track} />;
}
