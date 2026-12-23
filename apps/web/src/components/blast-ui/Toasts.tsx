"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Toaster, type ToastClassnames } from "sonner";

import { showToast, type ShowToast } from "./show-toast.tsx";
import styles from "./Toasts.module.css";

export type { ShowToast } from "./show-toast.tsx";
export type { ToastOptions } from "./ToastBody.tsx";

const noop: ShowToast = () => undefined;
const ToastContext = createContext<ShowToast>(noop);

/** Shows a toast in the shell's live region (does nothing outside a shell). */
export function useToast(): ShowToast {
  return useContext(ToastContext);
}

/**
 * Sends the toasts of everything inside to `show` instead of the shell's region: a surface that
 * says the outcome in its own words (Home's one-tap buy) keeps a shared trade path from saying it twice.
 */
export function ToastRoute({ show, children }: Readonly<{ show: ShowToast; children: ReactNode }>) {
  return <ToastContext value={show}>{children}</ToastContext>;
}

/** sonner's two wrappers around a custom toast's markup take no box, so the gate's children lay out in the toast. */
const TOAST_CLASSES: ToastClassnames = { content: styles.contents, title: styles.contents };
/** No hotkey: sonner's Alt+T would take focus from a field where macOS types "†". */
const NO_HOTKEY: string[] = [];

/**
 * Every toast on the site (FEATURE-MAP §18), on sonner (OA-28): one region, bottom right above the
 * dock (centred above the tab bar on phones), one look and one motion, in a polite live region. The
 * live tape in the header shows everybody's trades and is not a toast.
 *
 * A transaction of the viewer's own passes `transaction`: a green check, what happened, and "View
 * transaction" on the explorer they chose. It stays 10 s, so there is time to open it.
 * A plain toast lives 3.6 s; errors, actions and work in progress stay until used, dismissed or settled.
 * The pointer over the stack pauses the timers. sonner keeps the list, the timers and the exit;
 * `Toasts.module.css` draws the toast and its motion.
 *
 * The app shell mounts the region once.
 */
export function ToastProvider({ children }: Readonly<{ children: ReactNode }>) {
  const outer = useContext(ToastContext);
  if (outer !== noop) return children;
  return (
    <ToastContext value={showToast}>
      {children}
      <Toaster
        className={styles.toasts}
        customAriaLabel="Notifications"
        expand
        gap={8}
        hotkey={NO_HOTKEY}
        position="bottom-right"
        toastOptions={{ unstyled: true, className: styles.toast, classNames: TOAST_CLASSES }}
        visibleToasts={3}
      />
    </ToastContext>
  );
}
