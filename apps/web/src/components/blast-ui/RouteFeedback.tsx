"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import styles from "./RouteFeedback.module.css";

const RouteFeedbackContext = createContext<((href: string) => void) | null>(null);
const ABANDONED_NAVIGATION_MS = 15_000;

export function RouteFeedback({ children }: Readonly<{ children: ReactNode }>) {
  const pathname = usePathname();
  const [pendingFrom, setPendingFrom] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    setPendingFrom(null);
  }, []);

  useEffect(() => {
    window.addEventListener("popstate", clear);
    return () => {
      window.removeEventListener("popstate", clear);
      window.clearTimeout(timer.current);
    };
  }, [clear]);

  useEffect(() => {
    if (pendingFrom !== null && pendingFrom !== pathname) clear();
  }, [clear, pathname, pendingFrom]);

  const begin = useCallback((href: string) => {
    const destination = new URL(href, window.location.href);
    if (destination.origin !== window.location.origin) return;
    if (destination.pathname === window.location.pathname) return;

    window.clearTimeout(timer.current);
    setPendingFrom(window.location.pathname);
    timer.current = window.setTimeout(clear, ABANDONED_NAVIGATION_MS);
  }, [clear]);

  return (
    <RouteFeedbackContext value={begin}>
      {children}
      {pendingFrom !== null && pendingFrom === pathname ? (
        <div className={styles.progress} data-route-feedback="" role="status">
          <span className="sr-only">Opening page</span>
        </div>
      ) : null}
    </RouteFeedbackContext>
  );
}

export function useRouteFeedback() {
  return useContext(RouteFeedbackContext);
}

export function useRoutePush() {
  const router = useRouter();
  const begin = useRouteFeedback();

  return useCallback((href: string) => {
    begin?.(href);
    router.push(href);
  }, [begin, router]);
}
