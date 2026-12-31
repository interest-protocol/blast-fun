"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState, type ReactNode, type RefCallback } from "react";
import { createPortal } from "react-dom";

import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { CoinFlowSkeleton } from "./CoinFlow.tsx";
import { NEVER_BOUGHT, type HolderLine } from "./holder-line.ts";
import styles from "./bonding-coin.module.css";

// Keep the calculation inside the chart's live supply and currency providers. Only
// its placement changes between the phone market and the desktop execution rail.
const PositionHost = createContext<HTMLElement | null | undefined>(undefined);
const PlacePosition = createContext<RefCallback<HTMLDivElement> | null>(null);
// Open limit and DCA orders sit right under the position, wherever the position is placed.
const OrdersHost = createContext<HTMLElement | null | undefined>(undefined);
const PlaceOrders = createContext<RefCallback<HTMLDivElement> | null>(null);
// The short windows sit above the ticket, and read the chart's own price and stream (`CoinFlowPlacement`).
const FlowHost = createContext<HTMLElement | null>(null);
const PlaceFlow = createContext<RefCallback<HTMLDivElement> | null>(null);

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
  const [flowHost, placeFlow] = useSlotHost();
  // Measure only on departure. Neither account data nor the coin goes into storage.
  useEffect(() => {
    if (!host || !ordersHost) return;
    const measure = (slot: HTMLElement) => {
      const card = slot.querySelector("[data-coin-surface]");
      // A card on its way out has no place to keep.
      if (!card || card.closest("[inert]") || card.matches("details[open]") || card.querySelector("details[open]")) return 0;
      return card.getBoundingClientRect().height;
    };
    const remember = () => {
      try {
        const position = measure(host);
        const orders = measure(ordersHost);
        if (position || orders) {
          window.sessionStorage.setItem("blast.coinLayout", JSON.stringify({ at: Date.now(), width: window.innerWidth, position, orders }));
        } else window.sessionStorage.removeItem("blast.coinLayout");
      } catch { /* Optional storage. */ }
    };
    window.addEventListener("pagehide", remember);
    return () => window.removeEventListener("pagehide", remember);
  }, [host, ordersHost]);

  // A changed account or a closed position may never supply a replacement.
  useEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-restore-position], [data-restore-orders]");
    if (!root) return;
    const slot = root.querySelector("[data-coin-slot]");
    const width = window.innerWidth;
    const release = () => {
      for (const card of ["position", "orders"]) {
        root.removeAttribute("data-restore-" + card);
        root.style.removeProperty("--coin-" + card + "-height");
      }
    };
    const timer = window.setTimeout(release, 8000);
    const resized = () => { if (width !== window.innerWidth) release(); };
    window.addEventListener("resize", resized);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", resized);
      // Strict Mode replays effects without removing the slots.
      if (!slot?.isConnected) release();
    };
  }, []);
  return <PlacePosition value={place}><PlaceOrders value={placeOrders}><PositionHost value={host}><OrdersHost value={ordersHost}>
    <PlaceFlow value={placeFlow}><FlowHost value={flowHost}>{children}</FlowHost></PlaceFlow>
  </OrdersHost></PositionHost></PlaceOrders></PlacePosition>;
}

export function CoinPositionSlot({ preview = false }: Readonly<{ preview?: boolean }>) {
  const place = useContext(PlacePosition);
  const placeOrders = useContext(PlaceOrders);
  return place && <>
    <div ref={preview ? undefined : place} className={styles.positionSlot} data-coin-slot="position" data-phone-preview={preview || undefined}>
      <SkeletonBox className={styles.positionHold} />
    </div>
    <div ref={preview ? undefined : placeOrders} className={styles.positionSlot} data-coin-slot="orders" data-phone-preview={preview || undefined}>
      <SkeletonBox className={styles.ordersHold} />
    </div>
  </>;
}

/** The place above the trade panel for `CoinFlowPlacement`, at the height of what fills it. */
export function CoinFlowSlot() {
  const place = useContext(PlaceFlow);
  const placed = useContext(FlowHost) !== null;
  return place && <div ref={place} className={styles.flowSlot} data-flow-slot="">{!placed && <CoinFlowSkeleton />}</div>;
}

/** The short windows above the trade panel, or here, under the chart, where the ticket is a sheet. The stylesheet picks one before the page wakes. */
export function CoinFlowPlacement({ children, underChart = false }: Readonly<{ children: ReactNode; underChart?: boolean }>) {
  const host = useContext(FlowHost);
  return host && !underChart ? createPortal(children, host) : <div className={styles.flowInline} data-under-chart={underChart ? "" : undefined}>{children}</div>;
}

/** Places the coin's orders card under the position. Pages without a position slot show none. */
export function CoinOrdersPlacement({ children }: Readonly<{ children: ReactNode }>) {
  const host = useContext(OrdersHost);
  return host ? createPortal(children, host) : null;
}

const tradeButton = () => document.querySelector<HTMLElement>("[data-coin-trade-dock] button");

/**
 * Places the position card. Once `children` is null the last card fades out and the cards below glide into its place;
 * a first buy opens the place again. Only a change seen here moves: a card that arrives with the page, or follows
 * the layout from phone to desktop, is just there. `none`: the active wallet holds none, so a card once it holds some
 * is a buy, and a card while it still holds none (tokens in another wallet) is an answer that arrived.
 */
export function CoinPositionPlacement({ none = false, children }: Readonly<{ none?: boolean; children: ReactNode }>) {
  const host = useContext(PositionHost);
  const [last, setLast] = useState(children);
  const [hadNone, setHadNone] = useState(none);
  const [placed, setPlaced] = useState(false);
  const held = children !== null;
  if (held && last !== children) setLast(children);
  if (none && !hadNone) setHadNone(true);
  useLayoutEffect(() => {
    if (held) setPlaced(true); // eslint-disable-line react-hooks/set-state-in-effect -- A bought card's place must be committed closed first, or there is nothing to open.
  }, [held]);
  if (host === undefined) return children;
  return host && (held || placed)
    ? createPortal(<Collapse open={held && (placed || none || !hadNone)} keepMounted={false} className={styles.positionPlace} focusOnClose={tradeButton}>
      {held ? children : last}
    </Collapse>, host)
    : null;
}

/** Whether this page has a place for the orders card: the ticket offers orders only where they can be seen. */
export function useHasOrdersPlace(): boolean {
  return useContext(OrdersHost) !== undefined;
}

/** The card's figures while the cost is read: they keep their place. */
const READING = {
  percent: <SkeletonRegion inline label="Reading your cost"><SkeletonText>+00.0%</SkeletonText></SkeletonRegion>,
  basis: <SkeletonText>$00.00</SkeletonText>,
  pnl: <SkeletonText>+$0.00</SkeletonText>,
  entry: <SkeletonText>$00.0K</SkeletonText>,
  tone: undefined,
} as const;

function PositionHeading({ label, balance }: Readonly<{ label: string; balance: string | null | undefined }>) {
  return <>{label}
    {balance !== null && <span className={styles.positionBalance}> {balance ?? <SkeletonText>00.0M COIN</SkeletonText>}</span>}</>;
}

/**
 * `unknownCost` names why there is no cost, when the position says (every token was sent).
 * `received`: the part somebody sent ("40K JOEY"), in the balance and the value but not in the cost and the P&L.
 * `pending`: the cost is still being read, so the card draws its place and says nothing about it.
 * A null `line`: the holding itself is being read, so every figure keeps its place; `balance` is then undefined, or null
 * on a page that never names it. A page with a position slot shows the card, inside `CoinPositionPlacement`; any other
 * page shows `children` in line.
 */
export function CoinPosition({ line, label, balance, unknownCost, received, pending = false, children }: Readonly<{
  line: HolderLine | null; balance: string | null | undefined; label: string; unknownCost?: string; received?: string | null; pending?: boolean; children: ReactNode;
}>) {
  const placed = useContext(PositionHost) !== undefined;
  const phone = usePhoneLayout();
  if (!placed) return children;
  const heading = <PositionHeading label={phone && label === "Your position" ? "You hold" : label} balance={balance} />;
  const value = line?.value ?? <SkeletonText>$00.00</SkeletonText>;
  const figures = pending || !line ? READING : line.basis === null ? null : line;
  if (!figures) return (
    <section data-coin-surface="" className={styles.positionCard} data-coin-position="" data-value-only="" aria-label={label}>
      <h2>{heading}</h2>
      <span className={styles.positionValue}><strong>{value}</strong></span>
      <span className={styles.unknownCost}>{unknownCost ?? "Cost unavailable"}</span>
    </section>
  );
  const headline = <span className={styles.positionValue}>
    <strong>{value}</strong>
    <span className={styles.priceChange} data-direction={figures.tone}>{figures.percent}</span>
  </span>;
  const facts = <dl>
    <div><dt>Cost basis</dt><dd>{figures.basis}</dd></div>
    <div><dt>Open P&amp;L</dt><dd className={styles.priceChange} data-direction={figures.tone}>{figures.pnl}</dd></div>
    <div><dt>Entry MC<span className="sr-only"> at current supply</span></dt><dd>{figures.entry}</dd></div>
    {received && !pending && <div className={styles.receivedPart}><dt>{NEVER_BOUGHT}</dt><dd>{received}</dd></div>}
  </dl>;
  return phone ? (
    <details data-coin-surface="" className={styles.positionCard} data-coin-position="">
      <summary>
        <span>{heading}</span>
        <strong>{value}</strong>
        <span className={styles.priceChange} data-direction={figures.tone}>{figures === READING ? figures.percent : <>{figures.pnl}{figures.percent && ` · ${figures.percent}`}</>}</span>
      </summary>
      {facts}
    </details>
  ) : (
    <section data-coin-surface="" className={styles.positionCard} aria-label={label} data-coin-position="">
      <h2>{heading}</h2>
      {headline}
      {facts}
    </section>
  );
}
