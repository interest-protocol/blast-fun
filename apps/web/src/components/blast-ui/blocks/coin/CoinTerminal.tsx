"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { PriceCurrencySelect } from "./PriceCurrencySelect.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { CoinMetadataRow } from "./CoinMetadataRow.tsx";
import { CoinPageRanges, type CoinReturns } from "./coin-returns.ts";
import { CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { createPortal } from "react-dom";
import { CoinTradeRequest, CoinTradeResume, CoinTradeVisibility, onTradeModeRequest, type TradeSideRequest } from "./coin-trade-visibility.ts";
import { stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import styles from "./bonding-coin.module.css";

/** One terminal header: identity, live figures and market facts, with copyable metadata below. */
function CoinChartHeader({ identity, price, stats, pressure, metadata, showCurrency = true }: Readonly<{
  identity: ReactNode; price: ReactNode; stats?: ReactNode; pressure?: ReactNode; metadata: ReactNode; showCurrency?: boolean;
}>) {
  return <div className={styles.terminalHeader} data-coin-chart-header="" data-unit-shown="">
    <div className={styles.headerIdentity}>{identity}</div>
    {metadata && <CoinMetadataRow metadata={metadata} stats={stats} showCurrency={showCurrency} />}
    <div className={styles.headerPrice}>{price}</div>
    {showCurrency && <div className={styles.headerCurrency}><PriceCurrencySelect /></div>}
    {/* The facts and the bar under them share the one area, so the board's reading order holds at
        every width and a coin with no facts row still gets its pressure. */}
    {(stats || pressure) && <div className={styles.headerStats}>{stats}{pressure}</div>}
  </div>;
}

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

/** Give the plot and trade controls the same space regardless of the coin's data source. */
export function CoinTerminal({ identity, metadata, price, foot, chart, returns, overview, activity, recentCoins }: Readonly<{
  identity: ReactNode; metadata: ReactNode; price: ReactNode; foot: ReactNode;
  chart: ReactNode; returns: CoinReturns; overview: ReactNode; activity: ReactNode; recentCoins?: ReactNode;
}>) {
  const phone = usePhoneLayout();
  return <>
    <ChartCard head={<CoinChartHeader identity={identity} price={price} showCurrency={false} metadata={phone ? null : metadata} />} foot={foot}>
      <CoinPageRanges value={returns}>{recentCoins}{chart}</CoinPageRanges>
      {overview}
    </ChartCard>
    {activity}
    {phone && <CoinMetadataRow metadata={metadata} />}
  </>;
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

export function CoinTradePlacement({ execution, checks, verdict, symbol, resumeWallet = false, sheet: TradeSheet }: Readonly<{
  execution: ReactNode; checks?: ReactNode; resumeWallet?: boolean; symbol: string | null; sheet: ComponentType<CoinSheetProps>;
  /**
   * The risk level, drawn beside Buy in the docked bar. A docked ticket leaves the Checks card
   * out of sight, so the one word travels with the action; beside the side panel the card itself
   * sits under the ticket and says it.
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
    setRequest({ side });
    setOpen(true);
  }} size="lg" className={side === "sell" ? toolbar.action : undefined} variant={side === "sell" ? "default" : "primary"}>
    {side === "buy" ? "Buy" : "Sell"}
  </KitButton>;
  return <>
    {docked && (
      <>
        <div ref={prepareTicket} className={styles.tradeDock} data-coin-trade-dock="">
          {verdict}{action("buy")}{action("sell")}
        </div>
        <TradeSheet open={open} title={symbol ? `Trade $${symbol}` : "Trade"} onClose={() => { setOpen(false); setRequest(null); }}>
          <div ref={placeExecution} data-coin-execution="" />
        </TradeSheet>
      </>
    )}
    {!phone && (
      <aside className={styles.aside} id="coin-trade" tabIndex={-1}>
        <div className={styles.pinZone}>
          {!docked && <section aria-label="Trade" data-coin-surface="" className={styles.card} ref={hydrated ? placeExecution : undefined}>
            {hydrated ? null : execution}
          </section>}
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
