"use client";

import clsx from "clsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode, type Ref, type TouchEvent } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { TradeDockLoading } from "./CoinLoading.tsx";
import { CoinDetailsRow, CoinHeaderRow, type CoinHeaderMeta } from "./CoinMetadataRow.tsx";
import { CoinScrollHeader } from "./CoinScrollHeader.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import type { FlowWindow } from "./flow-windows.ts";
import { CoinChartToolsOpen, CoinPageRanges, PhoneFlowWindow, type CoinReturns } from "./coin-returns.ts";
import { CoinSidePanel } from "./side-panel.ts";
import { CoinTableDock } from "./table-dock.ts";
import { CoinTradesSide, useTradesSide } from "./trades-side.ts";
import { CoinFlowPlacement, CoinFlowSlot, CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { createPortal } from "react-dom";
import { CoinTradeRequest, CoinTradeResume, CoinTradeVisibility, onTradeModeRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { mediaStore, stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import fade from "../../FadeCard.module.css";
import styles from "./bonding-coin.module.css";

/** What the page opened in the trade box's place. The cards under it stay mounted, so a typed amount waits there. */
function useSidePanel(beside: boolean) {
  const side = useContext(CoinSidePanel);
  const place = side?.place;
  const column = useRef<HTMLDivElement>(null);
  const panel = beside ? side?.panel ?? null : null;
  const shown = panel !== null;
  useEffect(() => {
    if (!beside) return;
    place?.(true);
    return () => place?.(false);
  }, [beside, place]);
  useLayoutEffect(() => { if (column.current) column.current.scrollTop = 0; }, [shown]);
  return { panel, column, uncover: side?.close };
}

/** Two rows over the chart: who the coin is, how safe it looks and what to do with it, then its figures. */
function CoinChartHeader({ coin, identity, price, meta, narrow, phone, recentCoins }: Readonly<{
  coin: HeaderCoin; identity: ReactNode; price: ReactNode; recentCoins?: ReactNode; meta: CoinHeaderMeta; narrow: boolean; phone: boolean;
}>) {
  return <CoinScrollHeader coin={coin} phone={phone}>{(back) => <div className={styles.terminalHeader} data-coin-chart-header="" data-unit-shown="">
    {recentCoins}
    {back}
    <div className={styles.headerIdentity}>{identity}</div>
    <CoinHeaderRow meta={meta} narrow={narrow} />
    <div className={styles.headerPrice}>{price}</div>
  </div>}</CoinScrollHeader>;
}

type HeaderCoin = Parameters<typeof CoinScrollHeader>[0]["coin"];

/** Browsers publish no width for the strip where a swipe back starts; this one is a guess that costs the chart little. */
const SCREEN_EDGE_PX = 24;

/** A finger that starts at the screen's left edge goes back a page. The chart claims every sideways drag it hears of, so it never hears of this one. */
function leaveScreenEdge(event: TouchEvent) {
  if (event.touches.length === 1 && event.touches[0]!.clientX < SCREEN_EDGE_PX) event.stopPropagation();
}

/**
 * The price chart's card; `head` is the price row, so the price and the candles read as one block.
 * `foot` is a phone's line under the chart (the creator, the coin's address, the last trade), so only
 * the name, the price and the controls sit above the candles; a wider screen does not show it.
 */
export function ChartCard({ head, foot, children }: Readonly<{ head?: ReactNode; foot?: ReactNode; children: ReactNode }>) {
  return <section className={styles.marketChart} aria-label="Price chart" onTouchStartCapture={leaveScreenEdge}>
    {head}{children}
    {foot ? <div className={styles.chartFoot} data-chart-foot="">{foot}</div> : null}
  </section>;
}

const narrowCoin = mediaStore("(max-width: 1024px)");
export function useNarrowCoin() {
  return useSyncExternalStore(narrowCoin.subscribe, narrowCoin.snapshot, () => false);
}

/** Give the plot and trade controls the same space regardless of the coin's data source. */
export function CoinTerminal({ coin, identity, meta, price, foot, chart, returns, flow, flowUnderChart, overview, activity, recentCoins }: Readonly<{
  /** The coin as its mark draws it, for a phone's small header. */
  coin: HeaderCoin;
  identity: ReactNode; meta: CoinHeaderMeta; price: ReactNode; foot: ReactNode;
  chart: ReactNode; returns: CoinReturns; overview: ReactNode; activity: ReactNode; recentCoins?: ReactNode;
  /** The short windows' moves with their buys against sells: above the trade panel, or under the chart where that panel is a sheet. */
  flow?: ReactNode;
  /** At every width under the chart: the panel is on screen, and has no place kept for them. */
  flowUnderChart?: boolean;
}>) {
  const narrow = useNarrowCoin();
  const phone = usePhoneLayout();
  const [panel, setPanel] = useState<"details" | "tools" | null>(null);
  useEffect(() => {
    if (!narrow || !panel) return;
    function dismiss(event: Event) {
      if (!(event.target instanceof Element) || event.target.closest('dialog, [role="dialog"], [role="menu"]')) return;
      if (event.type === "pointerdown" && !event.target.closest("[data-kline-plot], [data-coin-chart-header]")) return;
      if (event instanceof KeyboardEvent && (event.key !== "Escape" || event.defaultPrevented)) return;
      if (event.type === "keydown") document.querySelector<HTMLElement>('[data-coin-chart-actions] button[aria-expanded="true"]')?.focus({ preventScroll: true });
      setPanel(null);
    }
    // When the user scrolls back to the phone chart, both triggers are below
    // the dock. Close the panel so it cannot cover the bottom of the plot.
    function backToChart() {
      if (window.scrollY <= 0 && !document.querySelector("dialog[open]")) setPanel(null);
    }
    if (phone) window.addEventListener("scroll", backToChart);
    document.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      window.removeEventListener("scroll", backToChart);
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [narrow, panel, phone]);
  const [flowWindow, setFlowWindow] = useState<FlowWindow>("24h");
  const phoneFlow = useMemo(() => phone ? { window: flowWindow, pick: setFlowWindow } : null, [phone, flowWindow]);
  const buysAndSells = flow && <CoinPageRanges value={returns}><CoinFlowPlacement underChart={flowUnderChart}>{flow}</CoinFlowPlacement></CoinPageRanges>;
  const history = <CoinPageRanges value={returns}>{recentCoins}</CoinPageRanges>;
  const historyBelow = narrow && !phone;
  const { side, setSlot } = useTradesSide();
  return <CoinTradesSide value={side}><PhoneFlowWindow value={phoneFlow}>
    <ChartCard head={<CoinChartHeader coin={coin} identity={identity} price={price} meta={meta} narrow={narrow} phone={phone}
      recentCoins={!historyBelow && history} />} foot={foot}>
      <CoinChartToolsOpen value={narrow && !phone ? panel === "tools" : null}>
        <div className={styles.plotRow} data-coin-chart="">
          <CoinPageRanges value={returns}>{chart}</CoinPageRanges>
          {side?.beside && <div ref={setSlot} className={styles.tradesSlot} />}
        </div>
      </CoinChartToolsOpen>
      {phone && buysAndSells}
      {narrow && <div className={styles.chartActions} data-coin-chart-actions="">
        <div data-coin-panel={panel === "details" ? "open" : "closed"} inert={panel !== "details"}>
          <CoinDetailsRow meta={meta} />
        </div>
        <div className={styles.actionPair}>
          <DisclosureButton size="md" aria-expanded={panel === "details"}
            onClick={() => setPanel(panel === "details" ? null : "details")}>Coin details</DisclosureButton>
          {/* A phone has them in the row right under its chart. */}
          {!phone && <DisclosureButton size="md" data-chart-tools-trigger="" aria-expanded={panel === "tools"}
            onClick={() => setPanel(panel === "tools" ? null : "tools")}>Chart tools</DisclosureButton>}
        </div>
        {historyBelow && history}
      </div>}
      {!phone && buysAndSells}
      {overview}
    </ChartCard>
    {activity}
  </PhoneFlowWindow></CoinTradesSide>;
}

export type CoinSheetProps = Readonly<{ open: boolean; title: string; onClose: () => void; children: ReactNode }>;

function useTicketHost(listen: boolean) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  // The portal stays mounted when its destination changes or the sheet closes.
  const placeExecution = useCallback((destination: HTMLElement | null) => {
    if (!destination) return;
    const panel = host ?? destination.ownerDocument.createElement("div");
    destination.append(panel);
    if (!host) setHost(panel);
  }, [host]);

  // Listen for a wallet return before the first dock tap, without activating the ticket.
  const prepareTicket = useCallback((dock: HTMLElement | null) => {
    if (dock && !host) setHost(dock.ownerDocument.createElement("div"));
  }, [host]);
  return { host, placeExecution, prepareTicket: listen ? prepareTicket : undefined };
}

/** Whether the ticket is a sheet behind a docked bar, which it always is on a phone. */
function useTicketDocked() {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  return { phone, docked: phone || stacked };
}

/** Buy or Sell in the docked bar. It keeps the focus, for the sheet to give back. */
function DockButton({ side, onPress }: Readonly<{ side: TradeSideRequest["side"]; onPress: (side: TradeSideRequest["side"]) => void }>) {
  const buy = side === "buy";
  return <KitButton aria-haspopup="dialog" onClick={(event) => {
    event.currentTarget.focus({ preventScroll: true });
    onPress(side);
  }} size="lg" className={buy ? undefined : toolbar.action} variant={buy ? "primary" : "default"}>{buy ? "Buy" : "Sell"}</KitButton>;
}

/** The docked bar: Buy and Sell, the table's tabs over them on a phone, the risk beside them on a tablet. */
function TradeDock({ prepare, phone, verdict, onTrade }: Readonly<{ prepare: Ref<HTMLDivElement> | undefined; phone: boolean; verdict: ReactNode; onTrade: (side: TradeSideRequest["side"]) => void }>) {
  const holdTable = useContext(CoinTableDock)?.hold;
  return <div ref={prepare} className={styles.tradeDock} data-coin-trade-dock="">
    {phone && holdTable && <div ref={holdTable} className={styles.dockTable} data-coin-table-tabs="" />}
    {!phone && verdict}<DockButton side="buy" onPress={onTrade} /><DockButton side="sell" onPress={onTrade} />
  </div>;
}

/** The ticket in its column. The page's HTML holds it in place until the browser moves the working one in. */
function ColumnTicket({ hydrated, place, children }: Readonly<{ hydrated: boolean; place: Ref<HTMLElement>; children: ReactNode }>) {
  return <>
    <CoinFlowSlot />
    <section aria-label="Trade" data-coin-surface="" className={clsx(styles.card, fade.solid)} ref={hydrated ? place : undefined}>
      {hydrated ? null : children}
    </section>
  </>;
}

export function CoinTradePlacement({ execution, claim, checks, verdict, symbol, resumeWallet = false, sheet: TradeSheet }: Readonly<{
  /** What the coin owes the viewer, right under the ticket: it arrives after the page and must not move the ticket. */
  claim?: ReactNode;
  execution: ReactNode; checks?: ReactNode; resumeWallet?: boolean; symbol: string | null; sheet: ComponentType<CoinSheetProps>;
  /**
   * The risk level, drawn beside Buy in a tablet's docked bar. A docked ticket leaves the Checks card
   * out of sight, so the one word travels with the action; beside the side panel the card itself
   * sits under the ticket and says it. A phone has the checks in its header.
   */
  verdict?: ReactNode;
}>) {
  const { phone, docked } = useTicketDocked();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<TradeSideRequest | null>(null);
  const { host, placeExecution, prepareTicket } = useTicketHost(resumeWallet && !open);
  const { panel, column, uncover } = useSidePanel(!docked && hydrated);
  const show = useCallback((next: TradeSideRequest | null) => {
    if (!docked) return uncover?.();
    setRequest(next);
    setOpen(true);
  }, [docked, uncover]);
  const resume = useCallback(() => show(null), [show]);
  // "Set a limit" or "Start DCA" on the orders card opens the docked ticket, or uncovers the rail's, which takes the mode itself.
  useEffect(() => onTradeModeRequest(({ side }) => show({ side })), [show]);
  // Under an open trader the ticket is as out of sight as in a closed sheet, so what comes of a press is said in a toast.
  const visible = docked ? open : panel === null;
  return <>
    {!hydrated && <TradeDockLoading checks={Boolean(verdict)} />}
    {docked && (
      <>
        <TradeDock prepare={prepareTicket} phone={phone} verdict={verdict} onTrade={side => show({ side })} />
        <TradeSheet open={open} title={symbol ? `Trade $${symbol}` : "Trade"} onClose={() => { setOpen(false); setRequest(null); }}>
          <div ref={placeExecution} data-coin-execution="" />
        </TradeSheet>
      </>
    )}
    {!phone && (
      <aside className={styles.aside} id="coin-trade" tabIndex={-1}>
        <div className={styles.pinZone} ref={column} data-panel={panel ? "" : undefined}>
          {panel && <div data-side-panel="" data-coin-surface="" className={clsx(styles.card, fade.solid)}>{panel}</div>}
          {!docked && <ColumnTicket hydrated={hydrated} place={placeExecution}>{execution}</ColumnTicket>}
          {claim}
          <CoinPositionSlot />
          {checks}
        </div>
      </aside>
    )}
    {host ? createPortal(<CoinTradeVisibility value={visible}>
      <CoinTradeResume value={visible ? null : resume}>
        <CoinTradeRequest value={docked ? request : null}>{execution}</CoinTradeRequest>
      </CoinTradeResume>
    </CoinTradeVisibility>, host) : null}
  </>;
}
