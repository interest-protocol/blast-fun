"use client";

import { behindModal } from "#web/components/ui-libraries/modal-focus.ts";
import { useLayoutEffect, useRef } from "react";

import { instantFeedback } from "./feedback-motion.ts";
import { EASE_IN_OUT, EASE_OUT, MOTION } from "./motion-tokens.ts";

type RowPosition = Readonly<{ id: string; top: number; left: number }>;
export type RankAnchor = Readonly<{ element: HTMLElement; top: number; left: number }>;

/** Include any in-flight rank translation at the moment the pointer reaches the target. */
export function rankAnchor(element: HTMLElement): RankAnchor {
  const [x, y] = (getComputedStyle(element).translate ?? "").split(" ").map(Number.parseFloat);
  return { element, top: element.offsetTop + (y || 0), left: element.offsetLeft + (x || 0) };
}

/** Where a coin stood on screen when its list let it go, so the list it joins next can show it coming from there. */
const departed = new Map<string, Readonly<{ left: number; top: number; at: number }>>();
const DEPARTED_MS = 5_000;
/** How far down a new row slides: half a list row, and no more for a tall card. */
const NEW_ROW_PX = 36;

/** The place a coin just left in another list, once: null when it left none lately. */
export function takeDeparture(id: string): Readonly<{ left: number; top: number }> | null {
  const place = departed.get(id);
  departed.delete(id);
  return place && performance.now() - place.at < DEPARTED_MS ? place : null;
}

function noteDepartures(list: HTMLElement, before: readonly RowPosition[], after: readonly RowPosition[]) {
  const kept = new Set(after.map((row) => row.id));
  const gone = before.filter((row) => row.id && !kept.has(row.id));
  if (!gone.length) return;
  // Row places are counted from the list's own positioned ancestor, as `offsetTop` is.
  const from = (list.firstElementChild as HTMLElement | null)?.offsetParent?.getBoundingClientRect() ?? list.getBoundingClientRect();
  const at = performance.now();
  for (const { id, left, top } of gone) departed.set(id, { left: from.left + left, top: from.top + top, at });
  while (departed.size > 64) departed.delete(departed.keys().next().value!);
}

type RankAnimations = Map<HTMLElement, Animation>;

function reordered(before: readonly RowPosition[], after: readonly RowPosition[]): boolean {
  return before.length !== after.length || after.some((row, index) => row.id !== before[index]?.id);
}

function cancelAnimations(animations: RankAnimations) {
  animations.forEach(animation => animation.cancel());
  animations.clear();
}

function moveFrames(row: HTMLElement, old: RowPosition, position: RowPosition, twoDimensional: boolean): Keyframe[] | null {
  const style = getComputedStyle(row);
  if (!twoDimensional) {
    const offset = !style.transform || style.transform === "none" ? 0 : new DOMMatrixReadOnly(style.transform).m42;
    const y = old.top - position.top + offset;
    return y === 0 ? null : [{ transform: `translateY(${y}px)` }, { transform: "translateY(0)" }];
  }
  const [offsetX, offsetY] = (style.translate ?? "").split(" ").map(Number.parseFloat);
  const x = old.left - position.left + (offsetX || 0);
  const y = old.top - position.top + (offsetY || 0);
  return x === 0 && y === 0 ? null : [{ translate: `${x}px ${y}px` }, { translate: "0 0" }];
}

function animateMoves(animations: RankAnimations, rows: readonly HTMLElement[], positions: readonly RowPosition[], before: readonly RowPosition[], {
  duration, twoDimensional, anchor,
}: Readonly<{ duration: number; twoDimensional: boolean; anchor?: RankAnchor }>) {
  const oldPositions = new Map(before.map(row => [row.id, row]));
  const moves = rows.flatMap((row, index) => {
    if (twoDimensional) {
      const box = row.getBoundingClientRect();
      if (box.top > window.innerHeight || box.bottom < 0 || box.left > window.innerWidth || box.right < 0) return [];
    }
    const position = positions[index]!;
    const old = oldPositions.get(position.id);
    return {
      row,
      // A new row comes down into the room the others make for it, by pixels: a running percentage can't be read back.
      frames: old ? moveFrames(row, old, position, twoDimensional)
        : twoDimensional ? [{ opacity: 0, translate: `0 ${-Math.min(row.offsetHeight / 2, NEW_ROW_PX)}px` }, { opacity: 1, translate: "0 0" }] : [{ opacity: 0 }, { opacity: 1 }],
      easing: old && !twoDimensional ? EASE_IN_OUT : EASE_OUT,
    };
  });
  cancelAnimations(animations);
  for (const { row, frames, easing } of moves) {
    if (row === anchor?.element || !frames || typeof row.animate !== "function") continue;
    const animation = row.animate(frames, { duration, easing });
    animations.set(row, animation);
    animation.onfinish = () => animations.delete(row);
  }
}

/**
 * Animate rank changes, in layout coordinates so scrolling never looks like a rank change.
 * Rows slide when the same list re-ranks (`view` changes within one `group`, such as a new sort);
 * a new `group` (another source or page) starts without motion. While `holding` (the previous
 * view's rows shown during a load), a Back/Forward restore stays motionless until the new rows land.
 */
export function useRankMotion<T extends HTMLElement = HTMLOListElement>(view: string, { group = view, holding = false, order, anchor }: Readonly<{
  group?: string; holding?: boolean; order?: string; anchor?: RankAnchor;
}> = {}) {
  const root = useRef<T>(null);
  const previous = useRef<{ view: string; group: string; order?: string; rows: RowPosition[] } | null>(null);
  const restoring = useRef(false);
  const animations = useRef<RankAnimations>(new Map());

  useLayoutEffect(() => {
    if (!anchor) return;
    const { element } = anchor;
    animations.current.get(element)?.cancel();
    animations.current.delete(element);
    return () => { element.style.removeProperty("translate"); };
  }, [anchor]);

  // A taller grid row above the target can change its layout position without changing its rank.
  useLayoutEffect(() => {
    if (!anchor) return;
    const { element, left, top } = anchor;
    const shift = `${left - element.offsetLeft}px ${top - element.offsetTop}px`;
    element.style.setProperty("translate", shift);
  });

  useLayoutEffect(() => {
    const list = root.current;
    if (!list) return;
    const before = previous.current;
    // Row offsets can force layout. No coordinates are needed for an instant update.
    if (behindModal(list) || instantFeedback() || document.visibilityState === "hidden") {
      cancelAnimations(animations.current);
      previous.current = null;
      if (!holding) restoring.current = false;
      return;
    }
    if (order !== undefined && before?.order === order && before.group === group && !restoring.current) {
      return;
    }
    const rows = Array.from(list.children).filter((row): row is HTMLElement => row instanceof HTMLElement);
    // Read all layout before writing animations. offsetTop excludes the running transform.
    const positions = rows.map(row => ({ id: row.dataset.listRow ?? "", top: row.offsetTop, left: row.offsetLeft }));
    // Held rows still belong to the old view and group: the landing is judged against them.
    previous.current = holding && before ? { ...before, rows: positions } : { view, group, order, rows: positions };
    const restored = restoring.current;
    if (!holding) restoring.current = false;
    if (!before || before.group !== group || restored) {
      cancelAnimations(animations.current);
      return;
    }
    if (!reordered(before.rows, positions)) return;
    noteDepartures(list, before.rows, positions);
    animateMoves(animations.current, rows, positions, before.rows, {
      duration: order !== undefined ? MOTION.smooth : before.view === view ? 180 : 240, anchor, twoDimensional: order !== undefined,
    });
  });

  useLayoutEffect(() => {
    const active = animations.current;
    const onRestore = () => { restoring.current = true; };
    const stop = () => cancelAnimations(active);
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("popstate", onRestore);
    return () => {
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("popstate", onRestore);
      cancelAnimations(active);
    };
  }, []);
  return root;
}
