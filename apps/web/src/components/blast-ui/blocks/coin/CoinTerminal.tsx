"use client";

import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { CoinChartHeader, ChartCard } from "#web/components/social/bonding/CoinPageParts.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { CoinMetadataRow } from "./CoinMetadataRow.tsx";
import { CoinPageRanges, type CoinReturns } from "#web/components/charts/kline/chart-coin.ts";
import { CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { createPortal } from "react-dom";
import { CoinTradeRequest, CoinTradeVisibility, type TradeSideRequest } from "#web/components/social/coins/coin-trade-visibility.ts";
import { stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import styles from "./bonding-coin.module.css";

/** Give the plot and trade controls the same space regardless of the coin's data source. */
export function CoinTerminal({ identity, metadata, price, foot, chart, returns, overview, activity }: Readonly<{
  identity: ReactNode; metadata: ReactNode; price: ReactNode; foot: ReactNode;
  chart: ReactNode; returns: CoinReturns; overview: ReactNode; activity: ReactNode;
}>) {
  const phone = usePhoneLayout();
  return <>
    <ChartCard head={<CoinChartHeader identity={identity} price={price} showCurrency={false} metadata={phone ? null : metadata} />} foot={foot}>
      <CoinPageRanges value={returns}>{chart}</CoinPageRanges>
      {overview}
    </ChartCard>
    {activity}
    {phone && <CoinMetadataRow metadata={metadata} />}
  </>;
}

export function CoinTradePlacement({ execution, checks, symbol }: Readonly<{ execution: ReactNode; checks?: ReactNode; symbol: string | null }>) {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  const docked = phone || stacked;
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<TradeSideRequest | null>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  // The portal stays mounted when its destination changes or the sheet closes.
  const placeExecution = useCallback((destination: HTMLElement | null) => {
    if (!destination) return;
    const panel = host ?? destination.ownerDocument.createElement("div");
    destination.append(panel);
    if (!host) setHost(panel);
  }, [host]);

  const action = (side: TradeSideRequest["side"]) => <KitButton aria-haspopup="dialog" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    setRequest({ side });
    setOpen(true);
  }} size="lg" variant={side === "sell" ? "default" : "primary"}>
    {side === "buy" ? "Buy" : "Sell"}
  </KitButton>;
  return <>
    {docked && (
      <>
        <div className={styles.tradeDock} data-coin-trade-dock="">
          {action("buy")}{action("sell")}
        </div>
        <TradeSheet open={open} title={symbol ? `Trade $${symbol}` : "Trade"} onClose={() => setOpen(false)}>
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
    {host ? createPortal(<CoinTradeVisibility value={!docked || open}>
      <CoinTradeRequest value={docked && open ? request : null}>{execution}</CoinTradeRequest>
    </CoinTradeVisibility>, host) : null}
  </>;
}
