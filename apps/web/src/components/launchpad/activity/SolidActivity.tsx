"use client";

import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import clsx from "clsx";
import { useLayoutEffect, useRef } from "react";

import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { EASE_OUT } from "#web/components/blast-ui/motion-tokens.ts";
import { prefersReducedMotion } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";

import styles from "./SolidActivity.module.css";

export type SolidCue = Readonly<{
  cursor: string;
  kind: "buy" | "sell" | "commit";
  amount: string | null;
  /** The wallet or callsign behind it, null while nobody said whose it is; absent when it cannot be the viewer's. */
  trader?: string | null;
  fresh: boolean;
  receivedAt?: number;
  large?: boolean;
  venue?: string;
}>;

const LABEL = { buy: "Buy", sell: "Sell", commit: "Committed" };
const HOLD_MS = 420;
const FADE_MS = 150;

function visibleFill(layer: HTMLSpanElement): boolean {
  const bounds = layer.getBoundingClientRect();
  return bounds.bottom > 0 && bounds.top < window.innerHeight && bounds.right > 0 && bounds.left < window.innerWidth;
}

function useSolidFill(cue: SolidCue | null, limitRestarts: boolean) {
  const fill = useRef<HTMLSpanElement>(null);
  const animation = useRef<Animation | null>(null);
  const lastStart = useRef(-Infinity);
  useLayoutEffect(() => () => animation.current?.cancel(), []);
  const newest = useRef<string | null>(cue?.cursor ?? null);
  const cursor = cue?.cursor;
  const fresh = cue?.fresh;

  useLayoutEffect(() => {
    const layer = fill.current;
    if (!cursor) return;
    const order = newest.current ? compareEventCursors(cursor, newest.current) : 1;
    if (order < 0) return;
    newest.current = cursor;
    if (!fresh) {
      animation.current?.cancel();
      animation.current = null;
      return;
    }
    if (order === 0 || !layer?.animate || document.hidden || behindModal(layer) || layer.closest("[inert]") || prefersReducedMotion() || !visibleFill(layer)) return;

    const now = performance.now();
    if (limitRestarts && now - lastStart.current < 500) return;
    lastStart.current = now;
    animation.current?.cancel();
    animation.current = layer.animate([
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: HOLD_MS / (HOLD_MS + FADE_MS), easing: EASE_OUT },
      { opacity: 0 },
    ], { duration: HOLD_MS + FADE_MS });
  }, [cursor, fresh, limitRestarts]);
  return fill;
}

function tradeAmount(cue: SolidCue, hidden: boolean, showSide: boolean) {
  if (hidden || cue.amount === null) return null;
  if (showSide || cue.kind === "commit") return cue.amount;
  return (cue.kind === "sell" ? "−" : "+") + cue.amount;
}

/**
 * The quiet amount stays in place. Only the confirmed foreground event lights the fill. While the viewer hides their
 * balances, a trade that is or may be theirs says only what it was, as on Home.
 */
export function SolidActivity({ cue, limitRestarts = false, showSide = false }: Readonly<{ cue: SolidCue | null; limitRestarts?: boolean; showSide?: boolean }>) {
  const fill = useSolidFill(cue, limitRestarts);
  const hidesOwn = useHidesOwn();
  if (!cue) return null;
  const hidden = cue.trader !== undefined && hidesOwn(cue.trader);
  const amount = tradeAmount(cue, hidden, showSide);
  const venue = cue.venue && ["bluefin", "cetus", "aftermath"].includes(cue.venue) ? cue.venue : null;
  return (
    <span className={styles.pill} data-solid-activity={cue.kind} data-large={(!hidden && cue.large) || undefined}>
      <span aria-hidden="true" className={styles.fill} ref={fill} />
      {venue ? <span className={styles.venue}><DexIdentity iconOnly venue={venue} /></span> : null}
      <span className={clsx(styles.amount, "ticker")}>
        {amount === null ? LABEL[cue.kind] : <>
          <span className={showSide ? undefined : "sr-only"}>{LABEL[cue.kind]} </span>
          {!showSide && cue.kind === "commit" ? <span aria-hidden="true" className={styles.commitLabel}>Commit </span> : null}
          {amount}
        </>}
      </span>
    </span>
  );
}
