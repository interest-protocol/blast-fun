"use client";

import { use, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";

import { rankAnchor, type RankAnchor } from "../../use-rank-motion.ts";
import { BuyModeFaces } from "./desktop/buy-mode-faces.ts";

type Slot<T> = RankAnchor & Readonly<{ group: string; key: string; index: number; row: T; rows: readonly T[] }>;

function findSlot<T>(event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>, rows: readonly T[], group: string) {
  const element = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-list-row]") : null;
  if (!element || element.parentElement !== event.currentTarget) return null;
  const index = Array.prototype.indexOf.call(event.currentTarget.children, element);
  const row = rows[index];
  const key = element.dataset.listRow;
  return row && key ? { group, key, index, row, rows, ...rankAnchor(element) } : null;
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

/** Buy mode: no coin moves while the mouse is over the list. One that left stays, inert, and new ones wait at the end. */
function stillRows<T>(rows: readonly T[], keyOf: (row: T) => string, slot: Slot<T>) {
  const live = new Map(rows.map((row) => [keyOf(row), row]));
  const inactive = new Set<string>();
  const shown = slot.rows.map((row) => {
    const key = keyOf(row);
    const now = live.get(key);
    if (!live.delete(key)) inactive.add(key);
    return now ?? row;
  });
  return { rows: [...shown, ...live.values()], inactive };
}

export function useRankHold<T>(rows: readonly T[], keyOf: (row: T) => string, group: string) {
  const still = use(BuyModeFaces) !== null;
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
  const shown = still && pinned ? stillRows(rows, keyOf, pinned) : orderedRows(rows, keyOf, pinned);
  const endPress = () => {
    if (!interaction.current.press) return;
    cancelAnimationFrame(releaseFrame.current);
    // Let the click from this press reach its original coin before releasing its slot.
    releaseFrame.current = requestAnimationFrame(() => update("press", null));
  };
  const controls = {
    onFocusCapture: (event: FocusEvent<HTMLElement>) => {
      if (event.target.matches(":focus-visible")) update("focus", findSlot(event, shown.rows, group));
    },
    onBlurCapture: () => update("focus", null),
    onPointerOver: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      const next = findSlot(event, shown.rows, group);
      // In Buy mode the gap between two coins is still the list.
      if (next || (!still && !interaction.current.hover?.element.inert)) update("hover", next);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (!still && event.pointerType === "mouse" && event.target === event.currentTarget) update("hover", null);
    },
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      cancelAnimationFrame(releaseFrame.current);
      update("press", findSlot(event, shown.rows, group));
    },
    onPointerUpCapture: endPress,
    onPointerCancel: endPress,
    onPointerLeave: () => { update("hover", null); endPress(); },
  };
  return { ...shown, controls, anchor: pinned ?? undefined };
}
