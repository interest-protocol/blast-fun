"use client";

import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

/**
 * Whether Blast mode is on in this tab. It spends real money at a click, so every visit starts with it off, and then
 * only the trader turns it off: another page of the site, another tab and a reload keep it (Jose, 2026-12-24).
 */
export const blastModeSwitch = createStore<boolean>()(() => false);

/** When the page was left with the mode on. It is there only between two pages, so a copied tab starts with the mode off. */
const LEFT_AT = "blast.blastModeLeftAt";
/** Away longer than this, coming back is a new visit. */
export const SAME_VISIT_MS = 10 * 60_000;

function leave(): void {
  if (blastModeSwitch.getState()) writeBrowserStorage("session", LEFT_AT, String(Date.now()));
}

function comeBack(): void {
  const leftAt = readBrowserStorage("session", LEFT_AT);
  if (leftAt === null) return;
  removeBrowserStorage("session", LEFT_AT);
  const away = Date.now() - Number(leftAt);
  blastModeSwitch.setState(away >= 0 && away < SAME_VISIT_MS, true);
}

/** Keeps the switch through a reload, and turns it off for a guest. Called once, by the header every page has. */
export function useKeptBlastMode(guest: boolean): void {
  const on = useStore(blastModeSwitch, (state) => state);
  useEffect(() => {
    comeBack();
    window.addEventListener("pagehide", leave);
    // The browser can also bring the whole page back as it was.
    window.addEventListener("pageshow", comeBack);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", comeBack);
    };
  }, []);
  useEffect(() => {
    if (guest && on) blastModeSwitch.setState(false, true);
  }, [guest, on]);
}
