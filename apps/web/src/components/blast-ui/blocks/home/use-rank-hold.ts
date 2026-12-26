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

/** How far a list's own read is. `whole`: every row asked for is in, or the read failed. `size`: how many the read that is in asked for. */
export type RankRead = Readonly<{ whole: boolean; size: number }>;

const WHOLE: RankRead = { whole: true, size: 0 };

/** The places in `before` that the live list still has, in the order the live list has them. */
function sameOrder<T>(before: readonly T[], rows: readonly T[], keyOf: (row: T) => string) {
  const known = new Set(before.map(keyOf));
  const live = rows.map(keyOf).filter((key) => known.has(key));
  return live.length === before.length && before.every((row, index) => keyOf(row) === live[index]);
}

/** The rows `before` does not have: those that would push a known one down wait (all, with no known one left), the rest join. */
function arrivals<T>(rows: readonly T[], before: readonly T[], keyOf: (row: T) => string, waits: boolean) {
  const known = new Set(before.map(keyOf));
  const isNew = (row: T) => !known.has(keyOf(row));
  const end = rows.findLastIndex((row) => !isNew(row));
  const waiting = waits ? rows.slice(0, end < 0 ? undefined : end + 1).filter(isNew) : [];
  return { waiting, joining: rows.filter(isNew).slice(waiting.length) };
}

/** The rows a hold keeps, and whether a longer read came in since. An untouched touch list starts again with that read. */
function keptRows<T>(own: Readonly<{ rows: readonly T[]; size: number }> | null, waits: boolean, size: number, touched: boolean) {
  const longer = own !== null && own.size < size;
  return { kept: waits && longer && !touched ? null : own?.rows ?? null, longer };
}

/** What waits behind the pill; null when the list on screen is the live one. */
function newsOf<T>(before: readonly T[], rows: readonly T[], waiting: readonly T[], keyOf: (row: T) => string, show: () => void): RankNews<T> | null {
  return waiting.length || !sameOrder(before, rows, keyOf) ? { waiting, show } : null;
}

/**
 * A list where no coin moves. It keeps the order on screen when it stops, and a coin that left stays, inert.
 * - Buy mode, while the mouse is over the list: a new coin takes the next place at the end and keeps it.
 * - Touch (`waits`), always: a finger gives no warning before it lands on a Buy, so new coins and a new order wait
 *   for the reader (`news`). Only rows after the last known one join, at the end, where they move nothing. So do the
 *   rows of a longer read (`size`), which the reader asked for by reaching the end. A list not `touched` yet takes that
 *   read in its own order.
 */
function useStillRows<T>(rows: readonly T[], keyOf: (row: T) => string, group: string, start: readonly T[] | null, waits: boolean, size: number, touched: boolean) {
  const [held, setHeld] = useState<Readonly<{ group: string; rows: readonly T[]; size: number }> | null>(null);
  const own = held?.group === group ? held : null;
  const { kept, longer } = keptRows(own, waits, size, touched);
  if (!start) {
    if (held) setHeld(null);
    return null;
  }
  const before = kept ?? start;
  const { waiting, joining } = arrivals(rows, before, keyOf, waits && !(kept && longer));
  const order = [...before, ...joining];
  if (!kept || joining.length || longer) setHeld({ group, rows: order, size: Math.max(own?.size ?? 0, size) });
  const live = new Map(rows.map((row) => [keyOf(row), row]));
  return {
    rows: order.map((row) => live.get(keyOf(row)) ?? row),
    inactive: new Set(order.map(keyOf).filter((key) => !live.has(key))),
    news: waits ? newsOf(before, rows, waiting, keyOf, () => setHeld(null)) : null,
  };
}

/**
 * `shown` is false for a list off screen (a phone lane beside the open one), which has nothing to press. A list no
 * finger touched since it was opened or sorted takes its first rows as they come, and holds them once its `read` is whole.
 */
export function useRankHold<T>(rows: readonly T[], keyOf: (row: T) => string, group: string, { shown = true, read = WHOLE }: Readonly<{ shown?: boolean; read?: RankRead }> = {}) {
  const still = use(BuyModeFaces) !== null;
  const touchScreen = useTouchScreen();
  // A laptop or tablet with both: the list follows whichever was used last.
  const [finger, setFinger] = useState<boolean | null>(null);
  const touch = (finger ?? touchScreen) && shown;
  const [visit, setVisit] = useState({ group, touched: false });
  if (visit.group !== group) setVisit({ group, touched: false });
  const touched = visit.group === group && visit.touched;
  const holds = touch && rows.length > 0 && (read.whole || touched);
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
  const start = (touch ? holds : still && pinned) ? ordered.rows : null;
  const list = useStillRows(rows, keyOf, group, start, touch, read.size, touched) ?? { ...ordered, news: null };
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
      if (event.pointerType === "touch") {
        setFinger(true);
        setVisit({ group, touched: true });
      }
      update("press", findSlot(event, list.rows, group));
    },
    onPointerUpCapture: endPress,
    onPointerCancel: endPress,
    onPointerLeave: () => { update("hover", null); endPress(); },
  };
  return { ...list, controls, anchor: pinned ?? undefined };
}
