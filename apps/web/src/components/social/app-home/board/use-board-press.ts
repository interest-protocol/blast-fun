"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { BoardHand, BoardSide } from "#web/components/blast-ui/blocks/home/board/BoardView.tsx";
import type { BuyModeRegister } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts";
import type { BuyModeFaceHandle, BuyModeNews, BuyModeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";

import { BuyModePress, CLICK_AGAIN, faceIn, LEAVE_FIRST, NOTHING_SENT } from "../buy-mode/buy-mode-press.ts";
import { BoardHandEvents } from "./board-hand.ts";
import { boardKey } from "./board-key.ts";

/** What a press sells before it is held for more: the first step of `buyModeCoin`. */
export const FIRST_SALE = "25%";

type BoardPressInput = Readonly<{
  /** The hand the board is drawn for, and what a tap of a finger does. */
  hand: BoardHand;
  side: BoardSide;
  onHand: (hand: BoardHand) => void;
  leave: () => void;
}>;

/** The press's own words where they do not fit the board: a finger taps, and nothing here opens a coin. */
function boardNote(note: string, hand: BoardHand): string {
  if (note === LEAVE_FIRST) return NOTHING_SENT;
  return note === CLICK_AGAIN && hand === "finger" ? "Tap again" : note;
}
const inBoardWords = (view: NonNullable<BuyModeView>, hand: BoardHand) => "note" in view ? { note: boardNote(view.note, hand) } : view;

function startBoardPress(board: RefObject<Element | null>, faces: ReadonlyMap<Element, BuyModeFaceHandle>, news: StoreApi<BuyModeNews>, input: RefObject<BoardPressInput>): () => void {
  const scope = new FeelScope(window);
  const now = () => performance.now();
  const hand = () => input.current.hand;
  const leave = () => input.current.leave();
  // The board does not stand in its own way, as any other open dialog or menu does. A focused toast closes on its own Escape.
  const taken = (target: EventTarget | null) => shortcutBlocked(target, board.current) || (target instanceof Element && target.closest("[data-sonner-toaster]") !== null);
  // Heard before the press: while a trade is held, any key only calls that off.
  scope.on<KeyboardEvent>(window, "keydown", (event) => {
    const shown = news.getState()?.view;
    const held = shown !== undefined && "side" in shown && !shown.sent;
    if (boardKey(event) && !held && !taken(event.target)) leave();
  });
  const events = new BoardHandEvents({
    scope, events: window, hand, now,
    side: () => input.current.side,
    onHand: (next) => input.current.onHand(next),
    trades: (target, side) => {
      const face = faceIn(faces, target);
      return face !== null && face.coin()[side].blocked === undefined;
    },
  });
  const press = new BuyModePress({
    scope, events, clicks: document, faces, taken, now, leave,
    // A finger on the page has it in front, whatever Safari says about the keyboard.
    focused: () => !document.hidden && (hand() === "finger" || document.hasFocus()),
    tell: (told) => news.setState(told && { ...told, view: inBoardWords(told.view, hand()) }, true),
  });
  return () => {
    press.dispose();
    scope.stop();
  };
}

const onScreen = {
  subscribe(listener: () => void) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  snapshot: () => !document.hidden,
};

/**
 * Real trades on the board, with the press Blast mode uses: a hold for more, a rest after every move, and nothing sent
 * when anything changed since the press. A mouse buys with its left button and sells with its right one; a finger trades
 * the side the switch says. It owns Escape too: the first one calls off a held trade, the next one leaves. Nothing is
 * heard once the board is no longer `on`, so none trades while it fades away.
 */
export function useBoardPress(board: RefObject<HTMLElement | null>, on: boolean, input: BoardPressInput): Readonly<{ news: StoreApi<BuyModeNews>; register: BuyModeRegister }> {
  const faces = useRef(new Map<Element, BuyModeFaceHandle>());
  const [news] = useState(() => createStore<BuyModeNews>()(() => null));
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  }, [input]);
  const register = useCallback<BuyModeRegister>((element, face) => {
    faces.current.set(element, { ...face, show: (view) => face.show(view && inBoardWords(view, latest.current.hand)) });
    return () => { faces.current.delete(element); };
  }, []);
  // A page in the background drops what it held. Back on screen, every square rests once more.
  const visible = useSyncExternalStore(onScreen.subscribe, onScreen.snapshot, () => false);
  useEffect(() => on && visible ? startBoardPress(board, faces.current, news, latest) : undefined, [board, news, on, visible]);
  return { news, register };
}
