"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";

/** Ours: a short wait before a mouse opens the rail, so a sweep to the window's edge does not flash it. */
export const RAIL_HOVER_INTENT_MS = 80;

/**
 * The desktop rail opens over the page while a mouse rests on it (after
 * {@link RAIL_HOVER_INTENT_MS}) or keyboard focus is inside it, and closes when
 * both leave. Escape closes it until the pointer comes back or focus leaves.
 * A touch or pen never opens it: the icons alone work there. Focus that comes
 * back to a control the mouse pressed (a dialog closing) does not open it.
 * Its More menu keeps it open while the menu is, whatever the pointer does,
 * because the menu's popup lives outside the rail. The page never reflows: the
 * rail's column keeps its 64 px and the open rail draws over the page.
 */
const EXPANDED_MENU = '[aria-haspopup="menu"][aria-expanded="true"]';

export function useRailOpen() {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hovered = useRef(false);
  const dismissed = useRef(false);
  const pressed = useRef<EventTarget | null>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  // The More trigger says whether its menu is open (`aria-expanded`); a trigger that unmounts lets go.
  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    const sync = () => setMenuOpen(node.querySelector(EXPANDED_MENU) !== null);
    const observer = new MutationObserver(sync);
    observer.observe(node, { subtree: true, childList: true, attributeFilter: ["aria-expanded"] });
    sync();
    return () => observer.disconnect();
  }, []);

  // Escape closes a rail the mouse opened even while focus is on the page; an open menu or dialog keeps its own Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || rail.current?.querySelector(EXPANDED_MENU)) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      clearTimeout(timer.current);
      dismissed.current = true;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // A rail that disappears under the mouse (Home's board taking over) never hears the pointer leave:
  // while it is open, any pointer over something else closes it. Its open menu's popup lives outside
  // the rail's DOM, and React counts a move from there back to the rail as no leave at all, so an
  // open menu leaves the hover alone.
  useEffect(() => {
    if (!open) return;
    const onOver = (event: globalThis.PointerEvent) => {
      const node = rail.current;
      if (event.pointerType !== "mouse" || !node || node.contains(event.target as Node)) return;
      if (node.querySelector(EXPANDED_MENU)) return;
      hovered.current = false;
      setOpen(keyboardFocusIn(node));
    };
    document.addEventListener("pointerover", onOver);
    return () => document.removeEventListener("pointerover", onOver);
  }, [open]);

  return {
    ref: rail,
    "data-open": open || menuOpen || undefined,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      hovered.current = true;
      dismissed.current = false;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpen(true), RAIL_HOVER_INTENT_MS);
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      hovered.current = false;
      clearTimeout(timer.current);
      setOpen(!dismissed.current && keyboardFocusIn(event.currentTarget));
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      pressed.current = event.target instanceof Element ? event.target.closest("a, button") : null;
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (dismissed.current || !event.currentTarget.contains(event.target)) return;
      if (event.target === pressed.current) return;
      pressed.current = null;
      if (event.target.matches(":focus-visible")) setOpen(true);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      dismissed.current = false;
      setOpen(hovered.current);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      // Keys inside a portaled menu or dialog bubble here through React; they are not the rail's.
      if (!event.currentTarget.contains(event.target as Node)) return;
      pressed.current = null;
      if (event.key !== "Escape") return;
      clearTimeout(timer.current);
      dismissed.current = true;
      setOpen(false);
    },
  };
}

function keyboardFocusIn(rail: HTMLElement): boolean {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && rail.contains(focused) && focused.matches(":focus-visible");
}
