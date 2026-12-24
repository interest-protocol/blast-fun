"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";

import { boardKey } from "./board-key.ts";
import { layBoard, liftBoard, onTop } from "./board-step.ts";
import type { BoardScreen, BoardScreenProps } from "./BoardScreen.tsx";

/** How long the helmet is held. */
const HOLD_MS = 750;
/** A finger that moves this far scrolls the page instead. */
const STILL_PX = 10;

/** The board's own file. This is the only place that asks for it. */
const loadBoard = async () => (await import("./BoardScreen.tsx")).BoardScreen;

/**
 * The hidden way to the board: the `*` key, or a finger or mouse held on the pink helmet of the header. This is all that
 * Home carries of it. The board itself is loaded by the one who opens it, and by nobody else.
 */
export function BoardDoor(props: Omit<BoardScreenProps, "onGone" | "openedMs">) {
  const [open, setOpen] = useState<Readonly<{ Screen: typeof BoardScreen; openedMs: number }> | null>(null);
  /** From the press that opens the board until it is gone, or until Back says no while it loads. */
  const visit = useRef<AbortController | null>(null);
  const end = () => visit.current?.abort();
  const enter = useEffectEvent(() => {
    if (open || visit.current?.signal.aborted === false) return;
    visit.current = new AbortController();
    const { signal } = visit.current;
    layBoard(signal, end);
    void loadBoard().then(
      (Screen) => { if (!signal.aborted) setOpen({ Screen, openedMs: Date.now() }); },
      () => {
        if (signal.aborted) return;
        liftBoard();
        end();
        showToast("The board did not load. Try again.", { tone: "error", id: "board" });
      },
    );
  });

  useEffect(() => {
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    // Only here is the helmet more than a link (`blast-ui.css`).
    document.documentElement.toggleAttribute("data-opens-board", true);
    let hold: Readonly<{ timer: number; at: number; x: number; y: number }> | null = null;
    let held = false;
    const drop = () => {
      if (hold) window.clearTimeout(hold.timer);
      hold = null;
    };
    const full = () => {
      drop();
      held = true;
      navigator.vibrate?.(16);
      enter();
    };
    const onDoor = (event: Event) => event.target instanceof Element && event.target.closest("[data-board-door]") !== null;

    window.addEventListener("keydown", (event) => {
      held = false;
      if (boardKey(event) && !shortcutBlocked(event.target)) enter();
    }, options);
    window.addEventListener("pointerdown", (event) => {
      drop();
      held = false;
      if (!event.isPrimary || event.button !== 0 || !onDoor(event)) return;
      hold = { timer: window.setTimeout(full, HOLD_MS), at: event.timeStamp, x: event.clientX, y: event.clientY };
    }, options);
    window.addEventListener("pointermove", (event) => {
      if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > STILL_PX) drop();
    }, options);
    window.addEventListener("pointerup", (event) => {
      // A busy phone hears of the finger's lift before the timer, which was due first.
      if (hold && event.timeStamp - hold.at >= HOLD_MS) full();
      else drop();
    }, options);
    window.addEventListener("blur", drop, options);
    // The phone took the finger away, so the lift that makes the step for Back never comes: a board still on its way stays away.
    window.addEventListener("pointercancel", (event) => {
      drop();
      if (held && event.isPrimary && !onTop()) end();
    }, options);
    // The browser's own menu for a held link would take the finger away.
    window.addEventListener("contextmenu", (event) => {
      if ((hold || held) && onDoor(event)) event.preventDefault();
    }, options);
    // The helmet is a link home: letting go of it after a full hold is not a click on it. The click of a key is.
    window.addEventListener("click", (event) => {
      if (!held || !onDoor(event)) return;
      held = false;
      event.preventDefault();
      event.stopPropagation();
    }, options);
    return () => {
      listening.abort();
      drop();
      end();
      document.documentElement.removeAttribute("data-opens-board");
    };
  }, []);

  return open && <open.Screen {...props} onGone={() => { end(); setOpen(null); }} openedMs={open.openedMs} />;
}
