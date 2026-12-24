"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

import { arrangeBoard, type BoardArrangement, type BoardStep } from "./board-arrange.ts";

const LOOK_MS = 1_000;
/** Squares move at most this often, however fast the market is. */
const MOVE_MS = 4_000;

function stands(before: BoardArrangement | null, { filter, room }: BoardStep): before is BoardArrangement {
  return before?.filter === filter && before.room.w === room.w && before.room.h === room.h && before.room.phone === room.phone;
}

/**
 * Where every square is now. Another filter or another size of board counts at once. The market moves squares only every
 * few seconds, and only after `busyUntil` (`performance.now()`): never under a hand that is using the board. Null while
 * the coins of a filter are still being read, so none of the last filter's squares stay.
 */
export function useBoardArrangement(step: BoardStep | null, busyUntil: RefObject<number>): BoardArrangement | null {
  const [arranged, setArranged] = useState<BoardArrangement | null>(null);
  let now = arranged;
  if (step && (!stands(arranged, step) || arranged.order.length === 0)) {
    const next = arrangeBoard(arranged, step);
    if (!stands(arranged, step) || next.order.length > 0) {
      now = next;
      setArranged(next);
    }
  }

  const movedAt = useRef(0);
  useEffect(() => {
    movedAt.current = performance.now();
  }, [arranged]);
  const look = useEffectEvent(() => {
    if (!step || !arranged || performance.now() < busyUntil.current) return;
    const known = new Set(step.coins.map(({ key }) => key));
    // A coin that left the lists leaves a hole, which does not wait.
    const hole = arranged.seated.some((key) => !known.has(key));
    if (hole || performance.now() - movedAt.current >= MOVE_MS) setArranged(arrangeBoard(arranged, { ...step, nowMs: Date.now() }));
  });
  useEffect(() => {
    const timer = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return step && now;
}
