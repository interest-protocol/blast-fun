"use client";

import { useEffect } from "react";

import { dismissToast } from "./toast-actions.ts";
import { showToast } from "./show-toast.tsx";
import { ToastLinkButton, ToastLinks, ToastProvider, type ToastOptions } from "./Toasts.tsx";

const ID = "catalog-toast";

/** Catalog only: the shell's toast region with one toast that stays, so a frame shows it open. `afterBuy` is a buy's second link. */
export function LiveToast({ title, options, afterBuy }: Readonly<{ title: string; options?: ToastOptions; afterBuy?: string }>) {
  useEffect(() => {
    showToast(title, { ...options, id: ID, life: Infinity });
    return () => dismissToast(ID);
  }, [title, options]);
  return <ToastProvider renderAfterBuy={afterBuy ? ({ link }) => <ToastLinks>{link}<ToastLinkButton>{afterBuy}</ToastLinkButton></ToastLinks> : null}>{null}</ToastProvider>;
}
