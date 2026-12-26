"use client";

import { use, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent } from "react";

import { rankAnchor, type RankAnchor } from "../../use-rank-motion.ts";
import { BuyModeFaces } from "./desktop/buy-mode-faces.ts";

type Slot<T> = RankAnchor & Readonly<{ group: string; key: string; index: number; row: T }>;

function findSlot<T>(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>, rows: readonly T[], group: string) {
  const element = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-list-row]") : null;
  if (!element || element.parentElement !== event.currentTarget) return null;
  const index = Array.prototype.indexOf.call(event.currentTarget.children, element);
  const row = rows[index];
  const key = element.dataset.listRow;
  return row && key ? { group, key, index, row, ...rankAnchor(element) } : null;
}

/** Reserve one displayed slot. Every other coin follows the live order, including new arrivals. */
function orderedRows<T>(rows: readonly T[], keyOf: (row: T) => string, slot: Slot<T> | null) {
  const inactive = new Set<string>();
  if (!slot) return { rows, inactive };
  const index = rows.findIndex(row => keyOf(row) === slot.key);
  if (index === slot.index) return { rows, inactive };
  const shown = rows.slice();
  // A departed target stays inert until release so a click cannot land on its replacement.
  if (index < 0) inactive.add(slot.key);
  else shown.splice(index, 1);
  shown.splice(slot.index, 0, rows[index] ?? slot.row);
  return { rows: shown, inactive };
}

const touchFirst = {
  subscribe(listener: () => void) {
    const query = window.matchMedia?.("(hover: none)");
    query?.addEventListener("change", listener);
    return () => query?.removeEventListener("change", listener);
  },
  get: () => window.matchMedia?.("(hover: none)").matches ?? false,
  server: () => false,
};

export const useTouchScreen = () => useSyncExternalStore(touchFirst.subscribe, touchFirst.get, touchFirst.server);

/** What a still list keeps back until its reader asks for it: new coins, or only a new order (none). */
export type RankNews<T> = Readonly<{ waiting: readonly T[]; show: () => void }>;

/** The places in `before` that the live list still has, in the order the live list has them. */
function sameOrder<T>(before: readonly T[], rows: readonly T[], keyOf: (row: T) => string) {
  const known = new Set(before.map(keyOf));
  const live = rows.map(keyOf).filter((key) => known.has(key));
  return live.length === before.length && before.every((row, index) => keyOf(row) === live[index]);
}

/**
 * A list where no coin moves. It keeps the order on screen when it stops, and a coin that left stays, inert.
 * - Buy mode, while the mouse is over the list: a new coin takes the next place at the end and keeps it.
 * - Touch (`waits`), always: a finger gives no warning before it lands on a Buy, so new coins and a new order wait
 *   for the reader (`news`). Only rows after the last known one join, at the end, where they move nothing.
 */
function useStillRows<T>(rows: readonly T[], keyOf: (row: T) => string, group: string, start: readonly T[] | null, waits: boolean) {
  const [held, setHeld] = useState<Readonly<{ group: string; rows: readonly T[] }> | null>(null);
  const kept = held?.group === group ? held.rows : null;
  if (!start) {
    if (held) setHeld(null);
    return null;
  }
  const last = new Set(kept?.map(keyOf));
  const end = rows.findLastIndex((row) => last.has(keyOf(row)));
  const before = kept ?? start;
  const known = new Set(before.map(keyOf));
  const fresh = rows.filter((row) => !known.has(keyOf(row)));
  // With none of its coins left, a touch list has no last known row: every new coin waits.
  const waiting = waits ? rows.slice(0, kept && end < 0 ? undefined : end + 1).filter((row) => !known.has(keyOf(row))) : [];
  const joining = fresh.slice(waiting.length);
  const order = [...before, ...joining];
  if (!kept || joining.length) setHeld({ group, rows: order });
  const live = new Map(rows.map((row) => [keyOf(row), row]));
  const news: RankNews<T> | null = waits && (waiting.length || !sameOrder(before, rows, keyOf)) ? { waiting, show: () => setHeld(null) } : null;
  return {
    rows: order.map((row) => live.get(keyOf(row)) ?? row),
    inactive: new Set(order.map(keyOf).filter((key) => !live.has(key))),
    news,
  };
}

/** `shown` is false for a list off screen (a phone lane beside the open one), which has nothing to press. */
export function useRankHold<T>(rows: readonly T[], keyOf: (row: T) => string, group: string, shown = true) {
  const still = use(BuyModeFaces) !== null;
  const touchScreen = useTouchScreen();
  // A laptop or tablet with both: the list follows whichever was used last.
  const [finger, setFinger] = useState<boolean | null>(null);
  const touch = (finger ?? touchScreen) && shown;
  const [slot, setSlot] = useState<Slot<T> | null>(null);
  const interaction = useRef<{ hover: Slot<T> | null; focus: Slot<T> | null; press: Slot<T> | null }>({
    hover: null, focus: null, press: null,
  });
  const releaseFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(releaseFrame.current), []);
  const update = (kind: keyof typeof interaction.current, next: Slot<T> | null) => {
    const active = interaction.current;
    if (active[kind]?.element === next?.element) return;
    active[kind] = next;
    setSlot(active.press ?? active.hover ?? active.focus);
  };
  useLayoutEffect(() => {
    const active = interaction.current;
    for (const kind of ["hover", "focus", "press"] as const) {
      const current = active[kind];
      if (current && (current.group !== group || !current.element.isConnected)) update(kind, null);
    }
    if (active.focus && !active.focus.element.contains(document.activeElement)) update("focus", null);
  });
  const pinned = slot?.group === group ? slot : null;
  const ordered = orderedRows(rows, keyOf, pinned);
  // Touch starts from the places on screen, so the first press after a mouse moves nothing either.
  const start = (touch ? rows.length > 0 : still && pinned) ? ordered.rows : null;
  const list = useStillRows(rows, keyOf, group, start, touch) ?? { ...ordered, news: null };
  const endPress = () => {
    if (!interaction.current.press) return;
    cancelAnimationFrame(releaseFrame.current);
    // Let the click from this press reach its original coin before releasing its slot.
    releaseFrame.current = requestAnimationFrame(() => update("press", null));
  };
  const controls = {
    onFocusCapture: (event: FocusEvent<HTMLElement>) => {
      if (event.target.matches(":focus-visible")) update("focus", findSlot(event, list.rows, group));
    },
    onBlurCapture: () => update("focus", null),
    onPointerOver: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      if (finger) setFinger(false);
      const next = findSlot(event, list.rows, group);
      // In Buy mode the gap between two coins is still the list.
      if (next || (!still && !interaction.current.hover?.element.inert)) update("hover", next);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (!still && event.pointerType === "mouse" && event.target === event.currentTarget) update("hover", null);
    },
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      cancelAnimationFrame(releaseFrame.current);
      if (event.pointerType === "touch" && !finger) setFinger(true);
      update("press", findSlot(event, list.rows, group));
    },
    onPointerUpCapture: endPress,
    onPointerCancel: endPress,
    onPointerLeave: () => { update("hover", null); endPress(); },
  };
  return { ...list, controls, anchor: pinned ?? undefined };
}
