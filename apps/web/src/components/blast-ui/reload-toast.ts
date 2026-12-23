"use client";

import { useEffect } from "react";

import { useToast } from "./Toasts";

const KEY = "blast:toast-after-reload";
const FRESH_MS = 30_000;

/** Keeps one plain toast line for the page this tab reloads into. False when storage is blocked: show it now instead. */
export function keepToastForReload(storage: Pick<Storage, "setItem"> | undefined, message: string, now = Date.now()): boolean {
  try {
    storage?.setItem(KEY, JSON.stringify({ message, at: now }));
    return storage !== undefined;
  } catch {
    return false;
  }
}

/** Drops a kept line, for a reload that did not happen. */
export function forgetToastForReload(storage: Pick<Storage, "removeItem"> | undefined): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/** The kept line once, if it was kept in the last 30 seconds. */
export function takeToastAfterReload(storage: Pick<Storage, "getItem" | "removeItem"> | undefined, now = Date.now()): string | null {
  try {
    const raw = storage?.getItem(KEY) ?? null;
    if (raw === null) return null;
    storage?.removeItem(KEY);
    const kept: unknown = JSON.parse(raw);
    if (!kept || typeof kept !== "object") return null;
    const { message, at } = kept as { message?: unknown; at?: unknown };
    if (typeof message !== "string" || typeof at !== "number" || at > now || now - at > FRESH_MS) return null;
    return message.slice(0, 200);
  } catch {
    return null;
  }
}

/** This tab's sessionStorage, or undefined when the browser blocks it. */
export function reloadToastStorage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** Shows the line a page kept before it reloaded this tab (an unlink that ended this tab's wallet session). */
export function useToastAfterReload(): void {
  const toast = useToast();
  useEffect(() => {
    const message = takeToastAfterReload(reloadToastStorage());
    if (message) toast(message);
  }, [toast]);
}

