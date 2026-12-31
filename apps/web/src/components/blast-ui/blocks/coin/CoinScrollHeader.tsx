"use client";

import clsx from "clsx";
import { createContext, use, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode, type RefCallback } from "react";
import { createPortal } from "react-dom";

import { CoinMark } from "../../CoinMark.tsx";
import { HOME_PATH } from "../../nav.ts";
import { PageBack } from "../../PageBack.tsx";
import { StatusIcon } from "../../ServiceStatus.tsx";
import styles from "./CoinScrollHeader.module.css";

/** Where the header's own market cap is drawn a second time, small, once the header has left the screen. */
const HeadlineHost = createContext<HTMLElement | null>(null);

/** The same place on a phone's full-screen chart, which covers both headers while it is open. The page has one. */
let fullHost: HTMLElement | null = null;
const fullListeners = new Set<() => void>();
function setFullHost(node: HTMLElement | null) {
  fullHost = node;
  for (const listener of fullListeners) listener();
}
function onFullHost(listener: () => void) {
  fullListeners.add(listener);
  return () => { fullListeners.delete(listener); };
}
const useFullHost = () => useSyncExternalStore(onFullHost, () => fullHost, () => null);

/** The coin and its market cap over a phone's full-screen chart. */
export function FullChartHeadline({ symbol }: Readonly<{ symbol: string }>) {
  return <div className={styles.full}><b className={styles.name}>${symbol.replace(/^\$/, "")}</b><span className={styles.figures} ref={setFullHost} /></div>;
}

/**
 * The coin header's lead figure and its move, for the small header too: one reading, so the two can never disagree.
 * `delayed`: live data stopped. The full header's own status icon has scrolled away with it, so the figure carries the mark.
 */
export function CoinHeadline({ delayed = false, children }: Readonly<{ delayed?: boolean; children: ReactNode }>) {
  const small = use(HeadlineHost);
  const host = useFullHost() ?? small;
  return host && createPortal(<>
    {delayed && <span className={styles.delayed} role="img" aria-label="Prices delayed" title="Prices delayed"><StatusIcon pending={false} tone="degraded" /></span>}
    {children}
  </>, host);
}

/** A phone's way back at the start of the coin's own header, which stands where the app's top bar is on other pages. */
export function CoinBack({ ref }: Readonly<{ ref?: RefCallback<HTMLElement> }>) {
  return <span className={styles.back} data-coin-back="" ref={ref}><PageBack arrow parent={{ href: HOME_PATH, label: "Home" }} /></span>;
}

/** The page that holds the header, and whether its first row is out of sight: scrolled away, or under the open table (`data-coin-table="open"` on the page). */
function useHeaderGone() {
  const [row, watch] = useState<HTMLElement | null>(null);
  const [past, setPast] = useState(false);
  const page = row?.closest<HTMLElement>("[data-coin-page]") ?? null;
  const onTable = useCallback((changed: () => void) => {
    if (!page) return () => {};
    const tables = new MutationObserver(changed);
    tables.observe(page, { attributeFilter: ["data-coin-table"] });
    return () => tables.disconnect();
  }, [page]);
  const table = useSyncExternalStore(onTable, () => page?.dataset.coinTable === "open", () => false);
  useEffect(() => {
    if (!row || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([seen]) => {
      if (seen) setPast(!seen.isIntersecting && seen.boundingClientRect.top < 0);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [row]);
  return { page, gone: past || table, watch };
}

/**
 * The small header a phone keeps in reach while the page is scrolled or its table is up: the way back, the coin and its market cap. It
 * comes in over the page once the header's own first row is gone, so nothing under it moves. Its height is
 * `--coin-bar-height` on the page, for whatever sticks or slides under it. `header` draws the full header.
 */
export function CoinScrollHeader({ coin, phone, children }: Readonly<{
  coin: Parameters<typeof CoinMark>[0]["coin"];
  phone: boolean;
  children: (back: ReactNode) => ReactNode;
}>) {
  const { page, gone, watch } = useHeaderGone();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const symbol = coin.symbol?.replace(/^\$/, "");
  return <HeadlineHost value={phone ? host : null}>
    {children(<CoinBack ref={watch} />)}
    {phone && page && createPortal(<div className={clsx(styles.bar, gone && styles.shown)} data-coin-bar={gone ? "shown" : ""} inert={!gone}>
      <CoinBack />
      <CoinMark coin={coin} size={28} />
      <b className={styles.name}>${symbol}</b>
      <span className={styles.figures} ref={setHost} />
    </div>, page)}
  </HeadlineHost>;
}
