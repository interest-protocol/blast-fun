"use client";

import { useEffect } from "react";

import { dismissToast } from "./toast-actions.ts";
import { showToast } from "./show-toast.tsx";
import { ToastProvider, type ToastOptions } from "./Toasts.tsx";

const ID = "catalog-toast";

/** Catalog only: the shell's toast region with one toast that stays, so a frame shows it open. */
export function LiveToast({ title, options }: Readonly<{ title: string; options?: ToastOptions }>) {
  useEffect(() => {
    showToast(title, { ...options, id: ID, life: Infinity });
    return () => dismissToast(ID);
  }, [title, options]);
  return <ToastProvider>{null}</ToastProvider>;
}
