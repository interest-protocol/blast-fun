"use client";

import { useEffect, useSyncExternalStore } from "react";

import type { RightClickBuy } from "#web/components/blast-ui/blocks/home/desktop/DesktopPreset.tsx";
import { setDevicePref, useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { watchRightClickBuy } from "#web/components/blast-ui/right-click-buy.ts";
import { blastUiRoot, mediaStore } from "#web/components/ui-libraries/browser-prefs.ts";

const mouse = mediaStore("(hover: hover) and (pointer: fine)");

/** The account's "Right-click to buy" switch: off until it is turned on, and null signed out or without a mouse. */
export function useRightClickBuy(accountId: string | null): RightClickBuy | null {
  const hasMouse = useSyncExternalStore(mouse.subscribe, mouse.snapshot, () => false);
  const { rightClickBuy } = useDevicePrefs();
  if (!accountId || !hasMouse) return null;
  const others = rightClickBuy.filter((account) => account !== accountId);
  return {
    on: others.length < rightClickBuy.length,
    onChange: (on) => setDevicePref("rightClickBuy", on ? [...others, accountId] : others),
  };
}

/** Listens for right-clicks on coins only while the switch is on. Mounted once, by the shell. */
export function useRightClickBuyPresses(accountId: string | null): void {
  const on = useRightClickBuy(accountId)?.on ?? false;
  useEffect(() => {
    if (!on) return;
    const root = blastUiRoot();
    // cursors.css shows the bolt over a coin.
    root?.setAttribute("data-right-click-buy", "");
    const stop = watchRightClickBuy(document);
    return () => {
      root?.removeAttribute("data-right-click-buy");
      stop();
    };
  }, [on]);
}
