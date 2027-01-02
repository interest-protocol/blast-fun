"use client";

import clsx from "clsx";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./ResizeEdge.module.css";

type Limits = Readonly<{ min: number; max: number; start: number }>;
type Grip = Readonly<{ id: number; at: number; from: number; rem: number }>;

/**
 * The edge of a panel, dragged to resize it; a double click gives it back its own size. The browser's `resize` has no
 * keyboard control and drags only from the end corner. Sizes are in rem, and the owner applies them.
 */
export function ResizeEdge({ label, edge, size, limits, panel, onDrag, onSize, className }: Readonly<{
  label: string;
  /** The side of the panel it sits on. */
  edge: "start" | "bottom";
  /** What was chosen, or null while the panel has its own size. */
  size: number | null;
  limits: Limits;
  /** The element whose size changes, measured when a drag begins. */
  panel: () => HTMLElement | null;
  /** Every move while the pointer is down, not to be remembered yet. */
  onDrag: (size: number | null) => void;
  /** The size to keep; null for the panel's own. */
  onSize: (size: number | null) => void;
  className?: string;
}>) {
  const grip = useRef<Grip | null>(null);
  const last = useRef<number | null>(null);
  const bounded = (value: number) => Math.round(Math.min(limits.max, Math.max(limits.min, value)) * 16) / 16;
  const across = edge === "start";
  const root = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  function measured(rem: number) {
    const box = panel()?.getBoundingClientRect();
    return box ? (across ? box.width : box.height) / rem : size ?? limits.start;
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const rem = root();
    last.current = null;
    grip.current = { id: event.pointerId, at: across ? event.clientX : event.clientY, from: measured(rem), rem };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const held = grip.current;
    if (held?.id !== event.pointerId) return;
    const moved = (across ? held.at - event.clientX : event.clientY - held.at) / held.rem;
    if (last.current === null && Math.abs(moved) * held.rem < 2) return;
    last.current = bounded(held.from + moved);
    onDrag(last.current);
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    if (grip.current?.id !== event.pointerId) return;
    grip.current = null;
    if (last.current === null) return;
    if (event.type === "pointerup") onSize(last.current);
    else onDrag(size);
  }
  function key(event: KeyboardEvent) {
    const steps: Readonly<Record<string, number>> = across ? { ArrowLeft: 1, ArrowRight: -1 } : { ArrowDown: 1, ArrowUp: -1 };
    const step = steps[event.key];
    const next = step ? bounded(measured(root()) + step) : event.key === "Home" ? limits.min : event.key === "End" ? limits.max : null;
    if (next === null) return;
    event.preventDefault();
    onSize(next);
  }
  return <div role="separator" tabIndex={0} aria-label={label} title={label + ". Double-click to reset"}
    aria-orientation={across ? "vertical" : "horizontal"} aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={size ?? limits.start}
    className={clsx(styles.edge, className)} data-edge={edge}
    onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onDoubleClick={() => onSize(null)} onKeyDown={key} />;
}
