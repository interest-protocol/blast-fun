"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { idleCode } from "./idle-code.ts";
import { ABANDONED_NAVIGATION_MS } from "./nav.ts";

const NavigationPending = createContext(false);

// Give navigation priority over speculative work like loading the Launch form
// and rendering adjacent lanes. Keep prepared content once it is ready.
export function useIdlePreparation() {
  const pending = useContext(NavigationPending);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (pending || ready) return;
    let cancel: (() => void) | undefined;
    const schedule = () => {
      cancel?.();
      if (document.visibilityState === "visible") cancel = idleCode(() => setReady(true));
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      document.removeEventListener("visibilitychange", schedule);
      cancel?.();
    };
  }, [pending, ready]);
  return ready;
}

const CoinIntentContext = createContext<(() => void) | undefined>(undefined);
const RouteFeedbackContext = createContext<((href: string, symbol?: string) => void) | null>(null);

export function useCoinIntent() {
  return useContext(CoinIntentContext);
}

export function RouteFeedback({ children, onBegin, onCoinIntent }: Readonly<{
  children: ReactNode;
  onBegin?: (pathname: string) => void;
  onCoinIntent?: () => void;
}>) {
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
    const from = window.location.pathname;
    setPending({ from, symbol });
    notify.current?.(destination.pathname);
    timer.current = window.setTimeout(clear, ABANDONED_NAVIGATION_MS);
  }, [clear]);

  return (
    <RouteFeedbackContext value={begin}>
      <NavigationPending value={pending !== null}>
        <CoinIntentContext value={onCoinIntent}>{children}</CoinIntentContext>
      </NavigationPending>
      {pending && pending.from === pathname && <OpeningPage symbol={pending.symbol} />}
    </RouteFeedbackContext>
  );
}

/** The thin progress line leaves the clicked row and Home controls unobstructed. */
export function OpeningPage({ symbol }: Readonly<{ symbol?: string }>) {
  return <div data-route-feedback="" role="status">
    <span className="sr-only">{symbol ? <>Opening <bdi>{symbol}</bdi>…</> : "Opening page"}</span>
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
