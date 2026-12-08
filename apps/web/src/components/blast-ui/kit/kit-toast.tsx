"use client";

import { toast } from "sonner";

import { KitToastView, type KitToastContent } from "./KitToast.tsx";
import { KIT_TOASTER_ID, LIFE_MS } from "./kit-toast-config.ts";

const PHONE = "(max-width: 760px)";
/** The pill's press closes the toast (`onAction`); there is nothing else to do. */
const DISMISS = { label: "Dismiss", onClick: () => undefined } as const;

type KitToastOptions = Readonly<{
  /** Reuse an id to replace a toast in place (a second buy updates the first). */
  id?: string;
  /** Milliseconds; `Infinity` keeps it until its action or `toast.dismiss(id)`. Default 3.6 s; a failure (`tone: "err"`) stays until dismissed. */
  duration?: number;
  /** The phone toast. Defaults to whether the viewport is phone-wide when it fires. */
  lg?: boolean;
  position?: "top-center";
}>;

/**
 * Fires one kit toast into {@link KitToaster}. Returns sonner's id, for
 * `toast.dismiss(id)` from `sonner`.
 */
export function kitToast(content: KitToastContent, { id, duration, lg = window.matchMedia(PHONE).matches, position }: KitToastOptions = {}) {
  // A failure stays until dismissed (blast-ui "Say what is missing"); the board's toast has no swipe, so it gets a Dismiss pill unless it brings its own action.
  const failure = content.tone === "err";
  const shown = failure && content.action === undefined ? { ...content, action: DISMISS } : content;
  return toast.custom((toastId) => <KitToastView {...shown} lg={lg} onAction={() => toast.dismiss(toastId)} />, {
    toasterId: KIT_TOASTER_ID,
    id,
    duration: duration ?? (failure ? Infinity : LIFE_MS),
    position,
    // The board's toast has no swipe; its timer, its action and `toast.dismiss` close it.
    dismissible: false,
  });
}
