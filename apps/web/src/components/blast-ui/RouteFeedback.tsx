"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { connectFirstTap } from "#web/lib/first-tap.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { rememberListOrigin } from "./list-restoration.ts";
import { readableUsdPrice } from "../../lib/market-format.ts";
import { idleCode } from "./idle-code.ts";
import { isHomePath } from "./nav.ts";
import styles from "./RouteFeedback.module.css";

export type CoinPreview = Readonly<{ name: string; marketCap: string | null; priceUsd: string | null }>;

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
const RouteFeedbackContext = createContext<((href: string, symbol?: string, coin?: CoinPreview) => void) | null>(null);
const ABANDONED_NAVIGATION_MS = 15_000;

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
  const [pending, setPending] = useState<{ from: string; symbol?: string; coin?: CoinPreview } | null>(null);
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

  const begin = useCallback((href: string, symbol?: string, coin?: CoinPreview) => {
    const destination = new URL(href, window.location.href);
    if (destination.origin !== window.location.origin) return;
    if (destination.pathname === window.location.pathname) return clear();

    window.clearTimeout(timer.current);
    const from = window.location.pathname;
    // Keep only public display values. This snapshot never seeds the quote or trading state.
    const preview = coin && isHomePath(from) && destination.pathname.startsWith("/coin/")
      ? { name: coin.name, marketCap: coin.marketCap, priceUsd: coin.priceUsd } : undefined;
    setPending({ from, symbol, coin: preview });
    notify.current?.(destination.pathname);
    timer.current = window.setTimeout(clear, ABANDONED_NAVIGATION_MS);
  }, [clear]);

  return (
    <RouteFeedbackContext value={begin}>
      <NavigationPending value={pending !== null}>
        <CoinIntentContext value={onCoinIntent}>{children}</CoinIntentContext>
      </NavigationPending>
      {pending && pending.from === pathname && <OpeningPage symbol={pending.symbol} coin={pending.coin} />}
    </RouteFeedbackContext>
  );
}

// Keep early feedback independent of the still-hydrating board and its providers.
export function FirstCoinTap() {
  const router = useRouter();
  const pathname = usePathname();
  const [opening, setOpening] = useState<{ symbol: string; coin: CoinPreview } | null>(null);
  useLayoutEffect(() => connectFirstTap((href, symbol, coin, signal) => {
    signal.addEventListener("abort", () => setOpening(null), { once: true });
    setOpening({ symbol, coin });
    warmCoinChart();
    rememberListOrigin(href);
    router.push(href);
  }), [router]);
  return opening && isHomePath(pathname) ? <OpeningPage {...opening} /> : null;
}

export function OpeningPage({ symbol, coin }: Readonly<{ symbol?: string; coin?: CoinPreview }>) {
  return <div className={styles.progress} data-route-feedback="" role="status">
    {symbol && coin ? (
      <div className={styles.preview} data-coin-preview="">
        <span><strong>Opening <bdi>{symbol}</bdi>…</strong><small><bdi>{coin.name}</bdi></small></span>
        {coin.priceUsd && <span><strong>{readableUsdPrice(coin.priceUsd)}</strong><small>Price</small></span>}
        {coin.marketCap && <span><strong>{coin.marketCap}</strong><small>Market cap</small></span>}
      </div>
    ) : symbol ? <span className={styles.destination}>Opening <bdi>{symbol}</bdi>…</span>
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
