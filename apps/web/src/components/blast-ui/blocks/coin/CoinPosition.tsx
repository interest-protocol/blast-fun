"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { HolderLine } from "./holder-line.ts";
import styles from "./bonding-coin.module.css";

// Keep the calculation inside the chart's live supply and currency providers. Only
// its placement changes between the phone market and the desktop execution rail.
const PositionHost = createContext<HTMLElement | null | undefined>(undefined);
const PlacePosition = createContext<((node: HTMLDivElement | null) => void) | null>(null);
// Open limit and DCA orders sit right under the position, wherever the position is placed.
const OrdersHost = createContext<HTMLElement | null | undefined>(undefined);
const PlaceOrders = createContext<((node: HTMLDivElement | null) => void) | null>(null);

export function CoinPositionProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [host, place] = useState<HTMLDivElement | null>(null);
  const [ordersHost, placeOrders] = useState<HTMLDivElement | null>(null);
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

/** `unknownCost` names why the cost is unknown, when the position says (tokens received by transfer). */
export function CoinPosition({ line, label, balance, unknownCost, children }: Readonly<{
  line: HolderLine; balance: string | null; label: string; unknownCost?: string; children: ReactNode;
}>) {
  const host = useContext(PositionHost);
  const phone = usePhoneLayout();
  if (host === undefined) return children;
  if (!host) return null;
  const heading = <>{phone && label === "Your position" ? "You hold" : label}
    {balance && <span className={styles.positionBalance}> {balance}</span>}</>;
  if (line.basis === null) return createPortal(
    <section data-coin-surface="" className={styles.positionCard} data-coin-position="" data-value-only="" aria-label={label}>
      <h2>{heading}</h2>
      <span className={styles.positionValue}><strong>{line.value}</strong></span>
      <span className={styles.unknownCost}>{unknownCost ?? "Cost unavailable"}</span>
    </section>, host);
  const headline = <span className={styles.positionValue}>
    <strong>{line.value}</strong>
    <span className={styles.priceChange} data-direction={line.tone}>{line.percent}</span>
  </span>;
  const facts = <dl>
    <div><dt>Cost basis</dt><dd>{line.basis}</dd></div>
    <div><dt>Open P&amp;L</dt><dd className={styles.priceChange} data-direction={line.tone}>{line.pnl}</dd></div>
    <div><dt>Entry MC<span className="sr-only"> at current supply</span></dt><dd>{line.entry}</dd></div>
  </dl>;
  return createPortal(phone ? (
    <details data-coin-surface="" className={styles.positionCard} data-coin-position="">
      <summary>
        <span>{heading}</span>
        <strong>{line.value}</strong>
        <span className={styles.priceChange} data-direction={line.tone}>{line.pnl} · {line.percent}</span>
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
