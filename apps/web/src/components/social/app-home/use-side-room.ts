"use client";

import { useSyncExternalStore } from "react";

import { mediaStore } from "#web/components/ui-libraries/browser-prefs.ts";

/** From this width the traders to follow stand beside the Theses. `DesktopHome.module.css` uses the same number. */
const room = mediaStore("(width >= 82rem)");

/** Whether they are on screen, so a narrower window reads nothing for them. False on the server. */
export function useSideRoom(): boolean {
  return useSyncExternalStore(room.subscribe, room.snapshot, () => false);
}
