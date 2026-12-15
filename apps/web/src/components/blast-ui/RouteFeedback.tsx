"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import styles from "./RouteFeedback.module.css";

const RouteFeedbackContext = createContext<((href: string, symbol?: string) => void) | null>(null);
const ABANDONED_NAVIGATION_MS = 15_000;

export function RouteFeedback({ children, onBegin }: Readonly<{ children: ReactNode; onBegin?: (pathname: string) => void }>) {
  // A new viewer must not resubscribe every link on the board.
  const notify = useRef(onBegin);
  useLayoutEffect(() => { notify.current = onBegin; }, [onBegin]);
  const pathname = usePathname();
  const [pending, setPending] = useState<{ from: string; symbol?: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    setPending(null);
  }, []);

  useEffect(() => {
    window.addEventListener("popstate", clear);
    return () => {
      window.removeEventListener("popstate", clear);
      window.clearTimeout(timer.current);
    };
  }, [clear]);

  if (pending && pending.from !== pathname) setPending(null);

  const begin = useCallback((href: string, symbol?: string) => {
    const destination = new URL(href, window.location.href);
    if (destination.origin !== window.location.origin) return;
    if (destination.pathname === window.location.pathname) return clear();

    window.clearTimeout(timer.current);
    setPending({ from: window.location.pathname, symbol });
    notify.current?.(destination.pathname);
    timer.current = window.setTimeout(clear, ABANDONED_NAVIGATION_MS);
  }, [clear]);

  return (
    <RouteFeedbackContext value={begin}>
      {children}
      {pending && pending.from === pathname && <OpeningPage symbol={pending.symbol} />}
    </RouteFeedbackContext>
  );
}

export function OpeningPage({ symbol }: Readonly<{ symbol?: string }>) {
  return <div className={styles.progress} data-route-feedback="" role="status">
    {symbol ? <span className={styles.destination}>Opening <bdi>{symbol}</bdi>…</span>
      : <span className="sr-only">Opening page</span>}
  </div>;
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
