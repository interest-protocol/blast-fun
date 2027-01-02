"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import styles from "./FullscreenPanel.module.css";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Preserve the mounted panel, including canvas state and nested popup targets, in the top layer. */
export function FullscreenPanel({ ref, label, className, onClose }: Readonly<{
  ref: RefObject<HTMLDialogElement | null>; label: string; className?: string; onClose: () => void;
}>) {
  return <dialog ref={ref} aria-label={label} className={className ? styles.fullChart + " " + className : styles.fullChart} onClose={onClose} />;
}

export function useFullscreenPanel(selector: string) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState<HTMLDialogElement | null>(null);
  // A new portal target remounts the live canvas and discards the trader's zoom.
  // Move the existing frame into the top layer and restore it before React unmounts.
  useLayoutEffect(() => {
    const button = trigger.current;
    const frame = button?.closest<HTMLElement>(selector);
    if (!expanded || !button || !frame?.parentElement) return;
    // Keep the rows below the chart in place. Otherwise scroll anchoring can
    // move the page by the entire plot height when the dialog closes.
    const space = frame.ownerDocument.createElement("div");
    space.style.blockSize = frame.getBoundingClientRect().height + "px";
    expanded.showModal();
    frame.replaceWith(space);
    expanded.append(frame);
    const release = focusModal(expanded);
    button.focus({ preventScroll: true });
    return () => {
      space.replaceWith(frame);
      expanded.close();
      release?.();
    };
  }, [expanded, selector]);
  const toggle = () => setExpanded(expanded ? null : dialog.current);
  const closed = () => {
    // The trigger travels with the toolbar. On Escape the browser tries to
    // restore focus before the toolbar is back in the page.
    if (dialog.current?.open) return;
    setExpanded(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  const show = (open: boolean) => setExpanded(open ? dialog.current : null);
  return { dialog, trigger, expanded, toggle, show, closed };
}
