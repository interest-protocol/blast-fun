"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { BuyModeRegister } from "#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx";
import type { BuyModeFaceHandle } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { FeelScope } from "#web/components/blast-feel/feel-scope.ts";

import { BuyModePress, faceIn } from "./buy-mode-press.ts";

/**
 * Buy mode for the desktop Home. Off at each visit and never kept: leaving Home, hiding the tab, signing out
 * or switching wallet (`available` false) turns it off.
 */
export function useBuyMode({ available, guest, onSignIn }: Readonly<{ available: boolean; guest: boolean; onSignIn: () => void }>) {
  const [wanted, setWanted] = useState(false);
  if (wanted && !available) setWanted(false);
  const on = wanted && available;
  const faces = useRef(new Map<Element, BuyModeFaceHandle>());
  const register = useCallback<BuyModeRegister>((element, face) => {
    faces.current.set(element, face);
    return () => { faces.current.delete(element); };
  }, []);
  const leave = () => setWanted(false);

  useEffect(() => {
    if (!on) return;
    const scope = new FeelScope(window);
    const off = () => setWanted(false);
    const press = new BuyModePress({
      scope, events: window, clicks: document,
      faceOf: (node) => faceIn(faces.current, node),
      taken: shortcutBlocked,
      focused: () => document.hasFocus(),
      now: () => performance.now(),
      leave: off,
    });
    scope.on(document, "visibilitychange", () => { if (document.hidden) off(); });
    return () => {
      press.dispose();
      scope.stop();
      // A page kept for Back comes back with the mode off.
      off();
    };
  }, [on]);

  /** The key and the menu entry. Says what it did, or null when Buy mode has no place here. */
  const toggle = (): string | null => {
    if (on) {
      leave();
      return "Buy mode off";
    }
    if (guest) {
      onSignIn();
      return "Sign in";
    }
    if (!available) return null;
    setWanted(true);
    return "Buy mode on";
  };
  return { on, leave, toggle, register: on ? register : null };
}
