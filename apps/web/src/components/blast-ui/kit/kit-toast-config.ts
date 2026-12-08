import { toast } from "sonner";

import type { ShowToast } from "../Toasts.tsx";

// Each toast targets this dock, independently of the app's general notifications.
export const KIT_TOASTER_ID = "kit";
export const LIFE_MS = 3600;

let docks = 0;
let shell: ShowToast | null = null;
let servers = 0;
/** A sticky kit failure's move to the shell's toast, by its sonner id, for when the dock leaves. */
const handoffs = new Map<string | number, () => void>();

/** Whether a `KitToaster` is on screen: a kit toast fired without one would wait in sonner's store and greet the next one. */
export function kitDockMounted(): boolean {
  return docks > 0;
}

/** The shell's `ToastProvider` serves its toast while mounted, for a kit toast with no dock; the returned function withdraws it. */
export function serveShellToast(show: ShowToast): () => void {
  servers += 1;
  shell = show;
  return () => {
    servers -= 1;
    if (servers === 0) shell = null;
  };
}

/** Shows a toast in the shell's region, if one is mounted. */
export function shellToast(...args: Parameters<ShowToast>): void {
  shell?.(...args);
}

/** Registers what to show in the shell if the dock leaves while this failure is still up. */
export function handOffOnLeave(id: string | number, show: () => void): void {
  handoffs.set(id, show);
}

/** Forgets a hand-off: its failure was dismissed, or a later toast took its id. */
export function dropHandOff(id: string | number): void {
  handoffs.delete(id);
}

/**
 * `KitToaster` holds the dock while it is mounted; the returned function releases it. When the last
 * dock leaves, its toasts close (sonner would replay them to the next dock, on the trader's return),
 * and a failure still up moves to the shell's toast, so it stays in view until dismissed.
 */
export function holdKitDock(): () => void {
  docks += 1;
  return () => {
    docks -= 1;
    if (docks > 0) return;
    const moving = new Map(handoffs);
    handoffs.clear();
    for (const live of toast.getToasts()) {
      if (!("toasterId" in live) || live.toasterId !== KIT_TOASTER_ID) continue;
      toast.dismiss(live.id);
      moving.get(live.id)?.();
    }
  };
}
