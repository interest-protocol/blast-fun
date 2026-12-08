"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";

export type HomeErrorToast = (message: string, detail: ReactNode, id?: string) => void;

/**
 * Home's failure toast. While the caller (a part that lives as long as Home) is mounted, it is the
 * kit toast in Home's own toaster. A slow failure that lands after the trader has left Home goes to
 * the shell's toast instead, because the kit toaster left with Home.
 */
export function useHomeErrorToast(): HomeErrorToast {
  const shellToast = useToast();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return function notify(message, detail, id) {
    if (mounted.current) kitToast({ tone: "err", text: detail, wrapText: true }, { id });
    // No id here: a kit toast still holding it would swallow this one into the gone kit dock.
    else shellToast(message, { tone: "error", titleContent: detail });
  };
}
