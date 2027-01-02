import { useSyncExternalStore } from "react";
import { pictureCovered } from "@blast/core/modules/social/coins/covered-pictures.ts";

// What this visitor asked to see, for as long as the tab is open: a reload covers it again.
const shown = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };

/** True while the picture is blurred. Asking once uncovers it on every surface. */
export function usePictureCovered(url: string | null | undefined): boolean {
  const covered = pictureCovered(url);
  return useSyncExternalStore(subscribe, () => covered && !shown.has(url!), () => covered);
}

export function togglePicture(url: string): void {
  if (!shown.delete(url)) shown.add(url);
  for (const listener of listeners) listener();
}
