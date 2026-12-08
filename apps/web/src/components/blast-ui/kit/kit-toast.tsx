"use client";

import { toast } from "sonner";

import type { ToastOptions } from "../Toasts.tsx";
import { KitToastView, type KitToastContent } from "./KitToast.tsx";
import { dropHandOff, handOffOnLeave, KIT_TOASTER_ID, kitDockMounted, LIFE_MS, shellToast } from "./kit-toast-config.ts";

const PHONE = "(max-width: 760px)";
/** The pill's press closes the toast (`onAction`); there is nothing else to do. */
const DISMISS = { label: "Dismiss", onClick: () => undefined } as const;

type KitToastOptions = Readonly<{
  /** Reuse an id to replace a toast in place (a second buy updates the first). */
  id?: string;
  /** Milliseconds; `Infinity` keeps it until its action or `toast.dismiss(id)`. Default 3.6 s; a failure (`tone: "err"`) stays until dismissed, unless its action is a link. */
  duration?: number;
  /** The phone toast. Defaults to whether the viewport is phone-wide when it fires. */
  lg?: boolean;
  position?: "top-center";
}>;

const SHELL_TONE = { ok: undefined, err: "error", neutral: "neutral" } as const;

/** The same message in the shell's toast, for a result that lands after the kit dock has left (the trader left Home). The shell toast has its own glyphs, so a custom `icon` and `num` are dropped. */
function toShell(content: KitToastContent, id: string): ToastOptions {
  const action = content.action;
  return {
    id,
    tone: SHELL_TONE[content.tone ?? "ok"],
    titleContent: content.text,
    ...(action === undefined ? {} : "href" in action ? { href: action.href, link: action.label } : { action }),
  };
}

/**
 * Shows it in the shell's toast now. The shell toast keeps its own ids (`kit:<id>`): sonner merges a create
 * into a record with the same id, so a kit toast's record still closing would swallow it.
 */
function shellIdOf(id: string | number): string {
  return `kit:${id}`;
}

function toShellNow(content: KitToastContent, id: string | number | undefined): string {
  const shellId = shellIdOf(id ?? crypto.randomUUID());
  // The shell toast's title is only its loading label; `titleContent` is what it shows.
  shellToast("", toShell(content, shellId));
  return shellId;
}

/**
 * Fires one kit toast into {@link KitToaster}. Returns sonner's id, for
 * `toast.dismiss(id)` from `sonner`. With no kit dock on screen it goes to the
 * shell's toast instead, so a late result is seen now rather than on the next visit.
 */
export function kitToast(content: KitToastContent, { id, duration, lg = window.matchMedia(PHONE).matches, position }: KitToastOptions = {}) {
  if (!kitDockMounted()) return toShellNow(content, id);
  // Back on Home, a toast for the same job replaces the copy that moved to the shell while the trader was away.
  if (id !== undefined) {
    const shellId = shellIdOf(id);
    // Only when one is up: a dismiss of an unknown id still joins sonner's dismissed set for the tab's life.
    if (toast.getToasts().some((shown) => shown.id === shellId)) toast.dismiss(shellId);
  }
  // A failure stays until dismissed (blast-ui "Say what is missing"); the board's toast has no swipe, so it gets a Dismiss pill unless it brings its own action.
  // A failure with a link closes on its timer: its only pill opens the link, and nothing else would close it.
  const failure = content.tone === "err";
  const linked = content.action !== undefined && "href" in content.action;
  const shown = failure && content.action === undefined ? { ...content, action: DISMISS } : content;
  const kitId = toast.custom((toastId) => <KitToastView {...shown} lg={lg} onAction={() => { dropHandOff(toastId); toast.dismiss(toastId); }} />, {
    toasterId: KIT_TOASTER_ID,
    id,
    duration: duration ?? (failure && !linked ? Infinity : LIFE_MS),
    position,
    // The board's toast has no swipe; its timer, its action and `toast.dismiss` close it.
    dismissible: false,
  });
  // Still up when the trader leaves Home: it moves to the shell's toast rather than vanish. A toast that
  // replaces it under the same id (a retry's receipt) takes the hand-off away, so no old failure moves.
  if (failure && !linked && duration === undefined) handOffOnLeave(kitId, () => { toShellNow(content, kitId); });
  else dropHandOff(kitId);
  return kitId;
}
