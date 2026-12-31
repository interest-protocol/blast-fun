"use client";

import { useSyncExternalStore } from "react";

import { mediaStore } from "#web/components/ui-libraries/browser-prefs.ts";

/**
 * From this width the side panels stand beside three lanes and every lane row still has room for its chart.
 * `Display.module.css` (the switch) and `DesktopHome.module.css` (the column) use the same number.
 */
const room = mediaStore("(width >= 82rem)");

/** Whether the side panels are on screen, so a narrower window reads nothing for them. False on the server. */
export function useSideRoom(): boolean {
  return useSyncExternalStore(room.subscribe, room.snapshot, () => false);
}
