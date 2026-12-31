"use client";

import { useRouter } from "next/navigation";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { idleCode } from "./idle-code.ts";
import { ABANDONED_NAVIGATION_MS, dropCoinOnItsWay } from "./nav.ts";
import { opensMarket, withLinkedSale, type OpeningCoin } from "./opening-coin.ts";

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
const OpeningCoinContext = createContext<OpeningCoin | null>(null);
const OpenedCoinContext = createContext<OpeningCoin | null>(null);
const RouteFeedbackContext = createContext<((href: string, coin?: OpeningCoin) => void) | null>(null);

export function useCoinIntent() {
  return useContext(CoinIntentContext);
}

/** The coin whose market is on its way, from the press until its page replaces this one. A raise is not one. */
export function useOpeningCoin() {
  return useContext(OpeningCoinContext);
}

/** The coin whose press led to this page, for the page's own loading screen. */
export function useOpenedCoin() {
  return useContext(OpenedCoinContext);
}

export function RouteFeedback({ children, onBegin, onCoinIntent }: Readonly<{
  children: ReactNode;
  onBegin?: (pathname: string, coin?: OpeningCoin) => void;
  onCoinIntent?: () => void;
}>) {
  // A new viewer must not resubscribe every link on the board.
  const notify = useRef(onBegin);
  useLayoutEffect(() => { notify.current = onBegin; }, [onBegin]);
  const pathname = usePublicPathname();
  const [pending, setPending] = useState<{ from: string; to: string; coin?: OpeningCoin; late?: true } | null>(null);
  const [opened, setOpened] = useState<{ to: string; coin?: OpeningCoin } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    setPending(null);
  }, []);

  useEffect(() => {
    const moved = () => {
      dropCoinOnItsWay();
      clear();
    };
    window.addEventListener("popstate", moved);
    return () => {
      window.removeEventListener("popstate", moved);
      window.clearTimeout(timer.current);
    };
  }, [clear]);

  const arrived = pending !== null && pending.from !== pathname;
  // Settled once the page is on screen, never while it is drawn: React keeps what a drawing wrote even when Back gives
  // that drawing up, takes Back's own `null` for no change, and the coin's frame stays over Home.
  useLayoutEffect(() => {
    if (!arrived) return;
    setPending(null); // eslint-disable-line react-hooks/set-state-in-effect -- Only a page on screen ends its press.
    setOpened(pending);
  }, [arrived, pending]);

  const begin = useCallback((href: string, pressed?: OpeningCoin) => {
    const destination = new URL(href, window.location.href);
    const coin = pressed && withLinkedSale(destination.pathname, pressed);
    if (destination.origin !== window.location.origin) return;
    if (destination.pathname === window.location.pathname) return clear();

    window.clearTimeout(timer.current);
    const from = window.location.pathname;
    setPending({ from, to: destination.pathname, coin });
    notify.current?.(destination.pathname, coin);
    // A page this late may still come, and its loading screen needs the coin; only the feedback stops.
    timer.current = window.setTimeout(() => setPending((now) => now && { ...now, late: true }), ABANDONED_NAVIGATION_MS);
  }, [clear]);

  const opening = arrived || pending?.late ? null : pending;
  const openingCoin = opening && opensMarket(opening.to, opening.coin) ? opening.coin : null;
  const landed = arrived ? pending : opened;
  const openedCoin = landed?.to === pathname ? landed.coin : null;
  return (
    <RouteFeedbackContext value={begin}>
      <NavigationPending value={opening !== null}>
        <CoinIntentContext value={onCoinIntent}>
          <OpeningCoinContext value={openingCoin ?? null}>
            <OpenedCoinContext value={openedCoin ?? null}>{children}</OpenedCoinContext>
          </OpeningCoinContext>
        </CoinIntentContext>
      </NavigationPending>
      {opening && <OpeningPage symbol={opening.coin?.symbol} />}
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

  return useCallback((href: string, coin?: OpeningCoin) => {
    begin?.(href, coin);
    router.push(href);
  }, [begin, router]);
}
