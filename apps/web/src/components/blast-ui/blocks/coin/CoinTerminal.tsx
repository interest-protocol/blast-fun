"use client";

import clsx from "clsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { TradeDockLoading } from "./CoinLoading.tsx";
import { CoinDetailsRow, CoinHeaderRow, type CoinHeaderMeta } from "./CoinMetadataRow.tsx";
import { CoinScrollHeader } from "./CoinScrollHeader.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { MenuIcon } from "../../Icons.tsx";
import { useShellActions } from "../../shell-actions.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { CoinChartToolsOpen, CoinPageRanges, type CoinReturns } from "./coin-returns.ts";
import { CoinFlowPlacement, CoinFlowSlot, CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { createPortal } from "react-dom";
import { CoinTradeRequest, CoinTradeResume, CoinTradeVisibility, onTradeModeRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { mediaStore, stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import fade from "../../FadeCard.module.css";
import styles from "./bonding-coin.module.css";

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

/**
 * The price chart's card; `head` is the price row, so the price and the candles read as one block.
 * `foot` is a phone's line under the chart (the creator, the coin's address, the last trade), so only
 * the name, the price and the controls sit above the candles; a wider screen does not show it.
 */
export function ChartCard({ head, foot, children }: Readonly<{ head?: ReactNode; foot?: ReactNode; children: ReactNode }>) {
  return <section className={styles.marketChart} aria-label="Price chart">
    {head}{children}
    {foot ? <div className={styles.chartFoot} data-chart-foot="">{foot}</div> : null}
  </section>;
}

const narrowCoin = mediaStore("(max-width: 1024px)");
export function useNarrowCoin() {
  return useSyncExternalStore(narrowCoin.subscribe, narrowCoin.snapshot, () => false);
}

/** Give the plot and trade controls the same space regardless of the coin's data source. */
export function CoinTerminal({ coin, identity, meta, price, foot, chart, returns, flow, overview, activity, recentCoins }: Readonly<{
  /** The coin as its mark draws it, for a phone's small header. */
  coin: HeaderCoin;
  identity: ReactNode; meta: CoinHeaderMeta; price: ReactNode; foot: ReactNode;
  chart: ReactNode; returns: CoinReturns; overview: ReactNode; activity: ReactNode; recentCoins?: ReactNode;
  /** The short windows' moves with their buys against sells: above the trade panel, or under the chart where that panel is a sheet. */
  flow?: ReactNode;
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
  const history = <CoinPageRanges value={returns}>{recentCoins}</CoinPageRanges>;
  const historyBelow = narrow && !phone;
  return <>
    <ChartCard head={<CoinChartHeader coin={coin} identity={identity} price={price} meta={meta} narrow={narrow} phone={phone}
      recentCoins={!historyBelow && history} />} foot={foot}>
      <CoinChartToolsOpen value={narrow ? panel === "tools" : null}>
        <CoinPageRanges value={returns}>{chart}</CoinPageRanges>
      </CoinChartToolsOpen>
      {narrow && <div className={styles.chartActions} data-coin-chart-actions="">
        <div data-coin-panel={panel === "details" ? "open" : "closed"} inert={panel !== "details"}>
          <CoinDetailsRow meta={meta} />
        </div>
        <div className={styles.actionPair}>
          <DisclosureButton size="md" aria-expanded={panel === "details"}
            onClick={() => setPanel(panel === "details" ? null : "details")}>Coin details</DisclosureButton>
          <DisclosureButton size="md" data-chart-tools-trigger="" aria-expanded={panel === "tools"}
            onClick={() => setPanel(panel === "tools" ? null : "tools")}>Chart tools</DisclosureButton>
        </div>
        {historyBelow && history}
      </div>}
      {flow && <CoinFlowPlacement>{flow}</CoinFlowPlacement>}
      {overview}
    </ChartCard>
    {activity}
  </>;
}

/** A phone's coin page has the whole screen: this opens what the app's bars hold on every other page. */
function DockMenu() {
  const run = useShellActions();
  return <BoardAction surface="plain" className={styles.dockMenu} data-coin-menu="" aria-haspopup="dialog" onClick={() => run("openCoinMenu")}>
    <MenuIcon />Menu
  </BoardAction>;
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

export function CoinTradePlacement({ execution, claim, checks, verdict, symbol, resumeWallet = false, sheet: TradeSheet, onSignIn }: Readonly<{
  /** For a guest. A phone's Buy and Sell open it instead of a ticket they cannot send; it answers false where no sign-in can open. */
  onSignIn?: () => boolean;
  /** What the coin owes the viewer, right under the ticket: it arrives after the page and must not move the ticket. */
  claim?: ReactNode;
  execution: ReactNode; checks?: ReactNode; resumeWallet?: boolean; symbol: string | null; sheet: ComponentType<CoinSheetProps>;
  /**
   * The risk level, drawn beside Buy in a tablet's docked bar. A docked ticket leaves the Checks card
   * out of sight, so the one word travels with the action; beside the side panel the card itself
   * sits under the ticket and says it. A phone has the checks in its header and Menu in this place.
   */
  verdict?: ReactNode;
}>) {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  const docked = phone || stacked;
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<TradeSideRequest | null>(null);
  const { host, placeExecution, prepareTicket } = useTicketHost(resumeWallet && !open);
  const resume = useCallback(() => {
    setRequest(null);
    setOpen(true);
  }, []);
  // "Set a limit" or "Start DCA" on the orders card opens the docked ticket; the rail takes the mode itself.
  useEffect(() => onTradeModeRequest(({ side }) => {
    if (!docked) return;
    setRequest({ side });
    setOpen(true);
  }), [docked]);
  const visible = !docked || open;
  const action = (side: TradeSideRequest["side"]) => <KitButton aria-haspopup="dialog" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    if (phone && onSignIn?.()) return;
    setRequest({ side });
    setOpen(true);
  }} size="lg" className={side === "sell" ? toolbar.action : undefined} variant={side === "sell" ? "default" : "primary"}>
    {side === "buy" ? "Buy" : "Sell"}
  </KitButton>;
  return <>
    {!hydrated && <TradeDockLoading checks={Boolean(verdict)} />}
    {docked && (
      <>
        <div ref={prepareTicket} className={styles.tradeDock} data-coin-trade-dock="">
          {phone ? <DockMenu /> : verdict}{action("buy")}{action("sell")}
        </div>
        <TradeSheet open={open} title={symbol ? `Trade $${symbol}` : "Trade"} onClose={() => { setOpen(false); setRequest(null); }}>
          <div ref={placeExecution} data-coin-execution="" />
        </TradeSheet>
      </>
    )}
    {!phone && (
      <aside className={styles.aside} id="coin-trade" tabIndex={-1}>
        <div className={styles.pinZone}>
          {!docked && <CoinFlowSlot />}
          {!docked && <section aria-label="Trade" data-coin-surface="" className={clsx(styles.card, fade.solid)} ref={hydrated ? placeExecution : undefined}>
            {hydrated ? null : execution}
          </section>}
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
