"use client";

import { useEffect } from "react";

import { dismissToast } from "./toast-actions.ts";
import { showToast } from "./show-toast.tsx";
import { ToastLinkButton, ToastProvider, type ToastOptions } from "./Toasts.tsx";

const ID = "catalog-toast";

/** Catalog only: the shell's toast region with one toast that stays, so a frame shows it open. `afterBuy` is a buy's second link, `also` a second action. */
export function LiveToast({ title, options, afterBuy, also }: Readonly<{ title: string; options?: ToastOptions; afterBuy?: string; also?: string }>) {
  useEffect(() => {
    showToast(title, { ...options, ...also && { also: { label: also, onClick: () => undefined } }, id: ID, life: Infinity });
    return () => dismissToast(ID);
  }, [title, options, also]);
  return <ToastProvider renderAfterBuy={afterBuy ? () => <ToastLinkButton>{afterBuy}</ToastLinkButton> : null}>{null}</ToastProvider>;
}
