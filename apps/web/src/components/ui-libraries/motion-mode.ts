"use client";

import { useSyncExternalStore } from "react";
import { deviceStore } from "./device-store.ts";

export const MODES = ["Full", "Subtle", "Off"] as const;
type Mode = typeof MODES[number];
const KEY = "blast.animations";

function read(fallback: Mode = "Full"): Mode {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (saved === "Off" || saved === "Subtle") return saved;
  } catch { return fallback; }
  return "Full";
}

/** The page's styles read the mode on `html`. Written there by the inline script, before the first paint: later, it would restyle the whole page. */
export const MOTION_MODE_BOOT_SCRIPT = `try{var m=JSON.parse(localStorage.getItem(${JSON.stringify(KEY)})||"null")}catch(e){}document.documentElement.dataset.blastMotion=m==="Off"||m==="Subtle"?m:"Full";`;

const mode = deviceStore<Mode>(read);
export const motionMode = () => typeof window === "undefined" ? "Full" : mode.get();
export const useMotionMode = () => useSyncExternalStore(mode.subscribe, motionMode, () => "Full" as const);
export function setMotionMode(value: Mode) {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* Page only. */ }
  mode.set(value);
}

export function installMotionMode() {
  const { dataset } = document.documentElement;
  const sync = () => { if (dataset.blastMotion !== motionMode()) dataset.blastMotion = motionMode(); };
  const changed = (event: StorageEvent) => {
    if (!event.key || event.key === KEY) mode.set(read());
  };
  // A different tab can write while the app shell is unmounted.
  mode.set(read(mode.get()));
  sync();
  const off = mode.subscribe(sync);
  window.addEventListener("storage", changed);
  return () => {
    off();
    window.removeEventListener("storage", changed);
    delete dataset.blastMotion;
  };
}
