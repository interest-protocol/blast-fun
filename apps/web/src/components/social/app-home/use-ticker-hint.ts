"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";

import { BUY_TICKER_MS } from "#web/components/blast-ui/blocks/home/buy-ticker.ts";
import { hintSentence, hintWords, type TickerHintView } from "#web/components/blast-ui/blocks/home/ticker-hint.ts";

import { homeTickerCoin } from "./ticker-coin.ts";
import { EMPTY_HINTS, goldHint, offerHints, takeHint, type HintQueue, type TickerHint } from "./ticker-hints.ts";

/**
 * The tab's one hint queue. Home's lane feed offers events as it finds them (`use-home-live.ts`); the
 * desktop header and the phone ticker both read the hint on show. One per tab, like the trade feed
 * behind the pill, so a lane switch or a remount never replays or doubles an event.
 */
let queue: HintQueue = EMPTY_HINTS;
let shown: TickerHintView | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The hint last read aloud, kept for the tab so a Home remount never reads it twice. */
let announced: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function viewOf(hint: TickerHint, expiresAt: number): TickerHintView {
  return {
    id: hint.id, expiresAt, kind: hint.kind, tier: hint.tier, gold: goldHint(hint),
    coin: { symbol: hint.coin.symbol, name: hint.coin.name, href: hint.coin.href, logo: hint.coin.logo, toneKey: hint.coin.coinType, kind: hint.coin.kind },
    ...hintWords(hint.kind, hint.tier),
  };
}

/**
 * While the tab is hidden nothing plays: the hint on show ends and the waiting ones go, as they would be
 * old news on return. The ids already seen stay, so recovery never replays an event.
 */
function rest() {
  queue = { ...queue, queue: [] };
  if (shown) {
    shown = null;
    emit();
  }
}

/** Ends the hint on show when its timer runs out and starts the next one when the spacing allows. */
function pump() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (document.hidden) return rest();
  const now = Date.now();
  let changed = false;
  if (shown?.expiresAt !== undefined && shown.expiresAt <= now) {
    shown = null;
    changed = true;
  }
  const next = shown ? { state: queue, hint: null, wait: null } : takeHint(queue, now);
  queue = next.state;
  if (next.hint) {
    shown = viewOf(next.hint, now + BUY_TICKER_MS);
    changed = true;
  }
  if (changed) emit();
  // Asked again when the hint on show ends, or when the spacing lets the next queued one start.
  const wait = shown?.expiresAt !== undefined ? shown.expiresAt - now : next.wait;
  if (wait !== null) timer = setTimeout(pump, Math.max(50, wait));
}

/** Hands the lane feed's new events to the pill. Only coins the ticker may name (`homeTickerCoin`) are kept. */
export function offerTickerHints(hints: readonly TickerHint[]): void {
  const kept = hints.filter((hint) => homeTickerCoin(hint.coin.coinType));
  if (!kept.length) return;
  queue = offerHints(queue, kept, Date.now());
  pump();
}

function subscribe(listener: () => void) {
  if (!listeners.size) document.addEventListener("visibilitychange", pump);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) document.removeEventListener("visibilitychange", pump);
  };
}

/** The market event the live pill shows now, or null. */
export function useTickerHint(): TickerHintView | null {
  return useSyncExternalStore(subscribe, () => shown, () => null);
}

/**
 * Reads each hint aloud once, as it takes the pill, through Home's polite status region (the one the
 * board's trades use). The pill's animated line stays hidden from assistive technology; hints are
 * already spaced at least `HINT_RULES.gapMs` apart, so the region never chatters.
 */
export function useAnnounceTickerHint(region: RefObject<HTMLElement | null>): void {
  const hint = useTickerHint();
  useEffect(() => {
    if (!hint || hint.id === announced) return;
    announced = hint.id;
    region.current?.replaceChildren(hintSentence(hint));
  }, [hint, region]);
}
