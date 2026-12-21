"use client";

import { createContext, useCallback, useContext, useState, type ReactNode, type RefCallback } from "react";
import { createPortal } from "react-dom";

import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { HolderLine } from "./holder-line.ts";
import styles from "./bonding-coin.module.css";

// Keep the calculation inside the chart's live supply and currency providers. Only
// its placement changes between the phone market and the desktop execution rail.
const PositionHost = createContext<HTMLElement | null | undefined>(undefined);
const PlacePosition = createContext<RefCallback<HTMLDivElement> | null>(null);
// Open limit and DCA orders sit right under the position, wherever the position is placed.
const OrdersHost = createContext<HTMLElement | null | undefined>(undefined);
const PlaceOrders = createContext<RefCallback<HTMLDivElement> | null>(null);

function useSlotHost() {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const place = useCallback<RefCallback<HTMLDivElement>>(node => {
    if (!node) return;
    setHost(node);
    // The phone slot can mount before the desktop rail detaches. Only clear our own slot.
    return () => setHost(current => current === node ? null : current);
  }, []);
  return [host, place] as const;
}

export function CoinPositionProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [host, place] = useSlotHost();
  const [ordersHost, placeOrders] = useSlotHost();
  return <PlacePosition value={place}><PlaceOrders value={placeOrders}><PositionHost value={host}><OrdersHost value={ordersHost}>
    {children}
  </OrdersHost></PositionHost></PlaceOrders></PlacePosition>;
}

export function CoinPositionSlot() {
  const place = useContext(PlacePosition);
  const placeOrders = useContext(PlaceOrders);
  return place && <>
    <div ref={place} className={styles.positionSlot} />
    <div ref={placeOrders} className={styles.positionSlot} />
  </>;
}

/** Places the coin's orders card under the position. Pages without a position slot show none. */
export function CoinOrdersPlacement({ children }: Readonly<{ children: ReactNode }>) {
  const host = useContext(OrdersHost);
  return host ? createPortal(children, host) : null;
}

/** Whether this page has a place for the orders card: the ticket offers orders only where they can be seen. */
export function useHasOrdersPlace(): boolean {
  return useContext(OrdersHost) !== undefined;
}

/** The card's figures while the cost is read: the balance and value are known, the rest keeps its place. */
const READING = {
  percent: <SkeletonRegion inline label="Reading your cost"><SkeletonText>+00.0%</SkeletonText></SkeletonRegion>,
  basis: <SkeletonText>$00.00</SkeletonText>,
  pnl: <SkeletonText>+$0.00</SkeletonText>,
  entry: <SkeletonText>$00.0K</SkeletonText>,
  tone: undefined,
} as const;

/**
 * `unknownCost` names why the cost is unknown, when the position says (tokens received by transfer).
 * `pending`: the cost is still being read, so the card draws its place and says nothing about it.
 */
export function CoinPosition({ line, label, balance, unknownCost, pending = false, children }: Readonly<{
  line: HolderLine; balance: string | null; label: string; unknownCost?: string; pending?: boolean; children: ReactNode;
}>) {
  const host = useContext(PositionHost);
  const phone = usePhoneLayout();
  if (host === undefined) return children;
  if (!host) return null;
  const heading = <>{phone && label === "Your position" ? "You hold" : label}
    {balance && <span className={styles.positionBalance}> {balance}</span>}</>;
  const figures = pending ? READING : line.basis === null ? null : line;
  if (!figures) return createPortal(
    <section data-coin-surface="" className={styles.positionCard} data-coin-position="" data-value-only="" aria-label={label}>
      <h2>{heading}</h2>
      <span className={styles.positionValue}><strong>{line.value}</strong></span>
      <span className={styles.unknownCost}>{unknownCost ?? "Cost unavailable"}</span>
    </section>, host);
  const headline = <span className={styles.positionValue}>
    <strong>{line.value}</strong>
    <span className={styles.priceChange} data-direction={figures.tone}>{figures.percent}</span>
  </span>;
  const facts = <dl>
    <div><dt>Cost basis</dt><dd>{figures.basis}</dd></div>
    <div><dt>Open P&amp;L</dt><dd className={styles.priceChange} data-direction={figures.tone}>{figures.pnl}</dd></div>
    <div><dt>Entry MC<span className="sr-only"> at current supply</span></dt><dd>{figures.entry}</dd></div>
  </dl>;
  return createPortal(phone ? (
    <details data-coin-surface="" className={styles.positionCard} data-coin-position="">
      <summary>
        <span>{heading}</span>
        <strong>{line.value}</strong>
        <span className={styles.priceChange} data-direction={figures.tone}>{pending ? figures.percent : <>{figures.pnl}{figures.percent && ` · ${line.percent}`}</>}</span>
      </summary>
      {facts}
    </details>
  ) : (
    <section data-coin-surface="" className={styles.positionCard} aria-label={label} data-coin-position="">
      <h2>{heading}</h2>
      {headline}
      {facts}
    </section>
  ), host);
}
