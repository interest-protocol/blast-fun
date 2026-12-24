"use client";

import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import { ownTrades } from "#web/components/blast-feel/trade-show.ts";
import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

type BlastMode = Readonly<{
  on: boolean;
  /** The wallet it spends from, "" until that is known. */
  wallet: string;
}>;

const OFF: BlastMode = { on: false, wallet: "" };

/**
 * Whether Blast mode is on in this tab. It spends real money at a click, so every visit starts with it off, and then it
 * stays on until the trader turns it off: another page of the site, another tab and a reload keep it (Jose, 2026-12-24).
 */
export const blastModeSwitch = createStore<BlastMode>()(() => OFF);

export function turnOnBlastMode(): void {
  blastModeSwitch.setState({ on: true, wallet: "" }, true);
}

export function turnOffBlastMode(): void {
  blastModeSwitch.setState(OFF, true);
}

/** The mode belongs to the first wallet it could spend from. Any other one finds it off. */
export function claimBlastMode(wallet: string): void {
  const { on, wallet: owner } = blastModeSwitch.getState();
  if (!on || owner === wallet) return;
  blastModeSwitch.setState(owner ? OFF : { on, wallet }, true);
}

/** When the page was left with the mode on, and the wallet. It is there only while the page reloads. */
const LEFT = "blast.blastModeLeft";
/** A reload that takes longer is a new visit. */
export const RELOAD_MS = 60_000;

/** The browser can bring this whole page back as it was, so the mode goes off here too. */
function leave(): void {
  const { on, wallet } = blastModeSwitch.getState();
  turnOffBlastMode();
  // After a reload no coin knows of a trade on its way, so a click there could buy a second time.
  const waiting = [...ownTrades.getState().values()].some(({ end }) => end === null);
  if (on && wallet && !waiting) writeBrowserStorage("session", LEFT, `${Date.now()} ${wallet}`);
}

function comeBack(): void {
  const left = readBrowserStorage("session", LEFT);
  if (left === null) return;
  removeBrowserStorage("session", LEFT);
  // A link, a bookmark and a tab opened from this one find the note too, and they are new visits.
  const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  if (entry?.type !== "reload") return;
  const [at, wallet = ""] = left.split(" ");
  const away = Date.now() - Number(at);
  if (away >= 0 && away < RELOAD_MS && wallet) blastModeSwitch.setState({ on: true, wallet }, true);
}

/** Keeps the switch through a reload, and turns it off for a guest. Called once, by the header every page has, at every width. */
export function useKeptBlastMode(guest: boolean): void {
  const on = useStore(blastModeSwitch, (mode) => mode.on);
  useEffect(() => {
    comeBack();
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
  useEffect(() => {
    if (guest && on) turnOffBlastMode();
  }, [guest, on]);
}
