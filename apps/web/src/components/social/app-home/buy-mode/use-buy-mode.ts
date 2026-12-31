"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { BuyModeRegister } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts";
import type { BuyModeFaceHandle, BuyModeNews } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { blastModeSwitch, claimBlastMode, turnOffBlastMode, turnOnBlastMode } from "#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts";
import { cancelCoinMotion } from "#web/components/blast-ui/coin-motion.ts";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { isMac } from "#web/components/blast-ui/platform.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";

import { dropWaitingBuys } from "../../trade/trade-rounds.ts";
import { BuyModePress } from "./buy-mode-press.ts";

/** A focused toast closes on its own Escape. */
function taken(target: EventTarget | null): boolean {
  return shortcutBlocked(target) || (target instanceof Element && target.closest("[data-sonner-toaster]") !== null);
}

/** Hears the mouse until the returned function runs. */
function startBuyMode(faces: ReadonlyMap<Element, BuyModeFaceHandle>, news: StoreApi<BuyModeNews>, aim: StoreApi<boolean | null>): () => void {
  // A coin still on its way to another column would let a press through to the coin below it.
  cancelCoinMotion();
  const scope = new FeelScope(window);
  const press = new BuyModePress({
    scope, events: window, clicks: document,
    faces, taken, mac: isMac(),
    focused: () => document.hasFocus() && !document.hidden,
    now: () => performance.now(),
    tell: (now) => {
      // A press on a coin moves no focus by itself. Once it holds a trade, the next key is the page's and not the amount field's.
      if (now && !("note" in now.view) && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      news.setState(now, true);
    },
    aim: (held) => aim.setState(held, true),
    // Escape first stops the buys that have not left, and then the mode.
    leave: () => { if (!dropWaitingBuys(blastModeSwitch.getState().wallet)) turnOffBlastMode(); },
  });
  scope.on(document, "visibilitychange", () => press.rest());
  return () => {
    press.dispose();
    scope.stop();
  };
}

type BuyModeInput = Readonly<{
  /** This view of Home lists coins that trade. */
  place: boolean;
  /** Signed in, with the live board here. */
  ready: boolean;
  /** The wallet that signs, once it is known. */
  wallet: string | undefined;
  guest: boolean;
  onSignIn: () => void;
}>;

/**
 * Buy mode for the desktop Home. It stays on in this tab until the trader turns it off (`blastModeSwitch`). While the
 * wallet or the live board is not here, it stays on and a coin says "Getting ready".
 */
export function useBuyMode({ place, ready, wallet, guest, onSignIn }: BuyModeInput) {
  const mode = useStore(blastModeSwitch, (state) => state);
  const signer = ready && wallet ? wallet : "";
  const mine = !signer || !mode.wallet || signer === mode.wallet;
  const on = mode.on && mine && place && !guest;
  const faces = useRef(new Map<Element, BuyModeFaceHandle>());
  const [news] = useState(() => createStore<BuyModeNews>()(() => null));
  const [aim] = useState(() => createStore<boolean | null>()(() => null));
  const register = useCallback<BuyModeRegister>((element, face) => {
    faces.current.set(element, face);
    return () => { faces.current.delete(element); };
  }, []);

  useLayoutEffect(() => {
    if (signer) claimBlastMode(signer);
  }, [signer, mode]);

  useEffect(() => on ? startBuyMode(faces.current, news, aim) : undefined, [aim, news, on]);

  /** The key and the menu entry. Says what it did, or null when Buy mode has no place here. */
  const toggle = (): string | null => {
    if (mode.on) {
      turnOffBlastMode();
      return "Blast mode off";
    }
    if (guest) {
      onSignIn();
      return "Sign in";
    }
    if (!place) return null;
    turnOnBlastMode();
    return "Blast mode on";
  };
  return { on, news, aim, wallet: on ? signer : null, leave: turnOffBlastMode, toggle, register: on ? register : null, entry: place ? { on, toggle } : undefined };
}
