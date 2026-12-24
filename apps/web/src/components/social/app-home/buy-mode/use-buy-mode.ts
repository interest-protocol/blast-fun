"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { BuyModeRegister } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts";
import type { BuyModeFaceHandle, BuyModeNews } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { isMac } from "#web/components/blast-ui/platform.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";

import { BuyModePress } from "./buy-mode-press.ts";

/** A focused toast closes on its own Escape. */
function taken(target: EventTarget | null): boolean {
  return shortcutBlocked(target) || (target instanceof Element && target.closest("[data-sonner-toaster]") !== null);
}

/** Hears the mouse until the returned function runs. `off` turns the mode off. */
function startBuyMode(faces: ReadonlyMap<Element, BuyModeFaceHandle>, news: StoreApi<BuyModeNews>, off: () => void): () => void {
  const scope = new FeelScope(window);
  const press = new BuyModePress({
    scope, events: window, clicks: document,
    faces, taken, mac: isMac(),
    focused: () => document.hasFocus() && !document.hidden,
    now: () => performance.now(),
    tell: (now) => news.setState(now, true),
    leave: off,
  });
  scope.on(document, "visibilitychange", () => { if (document.hidden) off(); });
  return () => {
    press.dispose();
    scope.stop();
    // A page kept for Back comes back with the mode off.
    off();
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
 * Buy mode for the desktop Home. Off at each visit and never kept: leaving Home, hiding the tab, signing out
 * or losing the wallet or the live board turns it off.
 */
export function useBuyMode({ place, ready, wallet, guest, onSignIn }: BuyModeInput) {
  const available = place && ready && Boolean(wallet);
  const [wanted, setWanted] = useState(false);
  if (wanted && !available) setWanted(false);
  const on = wanted && available;
  const faces = useRef(new Map<Element, BuyModeFaceHandle>());
  const [news] = useState(() => createStore<BuyModeNews>()(() => null));
  const register = useCallback<BuyModeRegister>((element, face) => {
    faces.current.set(element, face);
    return () => { faces.current.delete(element); };
  }, []);
  const leave = () => setWanted(false);

  useEffect(() => on ? startBuyMode(faces.current, news, () => setWanted(false)) : undefined, [news, on]);

  /** The key and the menu entry. Says what it did, or null when Buy mode has no place here. */
  const toggle = (): string | null => {
    if (on) {
      leave();
      return "Blast mode off";
    }
    if (guest) {
      onSignIn();
      return "Sign in";
    }
    if (!available) return null;
    setWanted(true);
    return "Blast mode on";
  };
  return { on, news, wallet: on && wallet ? wallet : null, leave, toggle, register: on ? register : null, entry: place ? { on, toggle } : undefined };
}
