"use client";

import { useSyncExternalStore } from "react";
import { deviceStore } from "./device-store.ts";

export const MODES = ["Full", "Subtle", "Off"] as const;
type Mode = typeof MODES[number];
const KEY = "blast.animations";

function read(): Mode {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (saved === "Off" || saved === "Subtle") return saved;
  } catch { /* Private windows keep the current page's choice. */ }
  return "Full";
}

const mode = deviceStore(read);
export const motionMode = () => typeof window === "undefined" ? "Full" : mode.get();
export const useMotionMode = () => useSyncExternalStore(mode.subscribe, motionMode, () => "Full" as const);
export function setMotionMode(value: Mode) {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* Page only. */ }
  mode.set(value);
}

export function installMotionMode() {
  const sync = () => { document.documentElement.dataset.blastMotion = motionMode(); };
  const changed = (event: StorageEvent) => {
    if (!event.key || event.key === KEY) mode.set(read());
  };
  sync();
  const off = mode.subscribe(sync);
  window.addEventListener("storage", changed);
  return () => {
    off();
    window.removeEventListener("storage", changed);
    delete document.documentElement.dataset.blastMotion;
  };
}
