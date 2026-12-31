"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { InspectWallet } from "#web/components/blast-ui/blocks/coin/inspect-wallet.ts";
import { CoinSidePanel } from "#web/components/blast-ui/blocks/coin/side-panel.ts";
import { CoinTableDock, useTableDock } from "#web/components/blast-ui/blocks/coin/table-dock.ts";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { useOwnTrader } from "#web/components/charts/kline/own-chart-trades.ts";
import { useFollowedTraders } from "#web/components/charts/kline/followed-traders.ts";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { useSmartMoney } from "#web/components/social/bonding/use-smart-money.ts";
import { ChartCandles, ChartMoment, ChartTrader, type ChartCandlesView, type ChartMomentRequest, type ChartTraderMarks } from "../chart/chart-focus.ts";
import { CLEAR, normalized, type Filters } from "./inspection.ts";
import { DEFAULT_TRADE_SIZE, type TradeSize } from "./trade-size.ts";
import { ShowOnChart } from "./trade-columns.ts";
import { TraderBody, TraderName, TraderSidePanel } from "./TraderPanel.tsx";
import { feedPlace, TradeViewContext, type LoadedTrader, type OpenTrader, type TradeView, type TraderCohortLabel } from "./trade-view.ts";

const NO_LABELS: ReadonlySet<TraderCohortLabel> = new Set();

/** The filters and the smallest size: what the coin's trade lists show. */
function useTradeFilters(kept: string | null) {
  const [filters, setFilters] = useState(CLEAR);
  const [size, setSize] = useState<TradeSize>(DEFAULT_TRADE_SIZE);
  const [request, jumpToTrades] = useState(0);
  const [labels, setLabels] = useState(NO_LABELS);
  const apply = useCallback((next: Filters, jump = false) => {
    setFilters(normalized(next));
    if (jump) jumpToTrades(previous => previous + 1);
  }, []);
  const reset = useCallback(() => {
    setFilters(CLEAR);
    setSize(DEFAULT_TRADE_SIZE);
  }, []);
  // The filters come back as they were left.
  useListContent(kept && "coin-trades:" + kept, { filters, size }, saved => {
    setFilters(normalized(saved.filters));
    setSize(saved.size);
  }, { restoreOnMount: true });
  // A label once seen keeps its filter, so the row of filters does not change as trades scroll past.
  const seeLabels = useCallback((seen: readonly TraderCohortLabel[]) => setLabels(known =>
    seen.every(label => known.has(label)) ? known : new Set([...known, ...seen])), []);
  return useMemo(() => ({ filters, apply, reset, size, setSize, request, labels, seeLabels }), [filters, apply, reset, size, request, labels, seeLabels]);
}

function sameTrades(held: LoadedTrader, next: LoadedTrader) {
  return held.address === next.address && held.tags.join() === next.tags.join() && held.rows.length === next.rows.length &&
    held.rows.every((row, index) => row.position === next.rows[index]!.position && row.at === next.rows[index]!.at && row.profile === next.rows[index]!.profile);
}

/** A wallet whose trades on the page a tab lists by itself. */
function useWatched() {
  const [watched, setWatched] = useState<LoadedTrader | null>(null);
  const watch = useCallback((address: string | null) => setWatched(address ? { address, tags: [], tagged: "", rows: [] } : null), []);
  const publishWatched = useCallback((next: LoadedTrader) => setWatched(held => !held || held.address !== next.address || sameTrades(held, next) ? held : next), []);
  return useMemo(() => ({ watched, watch, publishWatched }), [watched, watch, publishWatched]);
}

/** The one trader the page has open, whichever tab they were opened from. */
function useOpenTrader() {
  const { owns } = useOwnAmounts();
  const [trader, setTrader] = useState<OpenTrader & Readonly<{ mine: boolean }> | null>(null);
  // One opened as the viewer's own is not "You" to whoever signs in next, nor to nobody.
  if (trader?.mine && !owns(trader.address)) setTrader(null);
  const [loaded, setLoaded] = useState<LoadedTrader | null>(null);
  // The list tells it on every new trade: the same trades again change nothing.
  const publishLoaded = useCallback((next: LoadedTrader | null) => setLoaded(held => held && next && sameTrades(held, next) ? held : next), []);
  const opener = useRef<HTMLElement | null>(null);
  const dismiss = useCallback(() => {
    setTrader(null);
    publishLoaded(null);
  }, [publishLoaded]);
  const closeTrader = useCallback(() => {
    dismiss();
    // The pressed name takes focus back, unless its row has left the list.
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    opener.current = null;
  }, [dismiss]);
  const select = useCallback((address: string, name: string) => {
    if (address === trader?.address) return closeTrader();
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    publishLoaded(null);
    setTrader({ address, name, mine: owns(address) });
  }, [trader, owns, closeTrader, publishLoaded]);
  return { trader, loaded, publishLoaded, dismiss, closeTrader, select };
}

/** One candle's trades: asked for from the filters, answered by a tap on the chart. */
function useChartCandles(apply: TradeView["apply"], showChart: () => void): ChartCandlesView {
  const [charts, setCharts] = useState(0);
  const [asked, setAsked] = useState(false);
  const offer = useCallback(() => {
    setCharts(count => count + 1);
    return () => { setCharts(count => count - 1); setAsked(false); };
  }, []);
  const ask = useCallback(() => { setAsked(true); showChart(); }, [showChart]);
  const cancel = useCallback(() => setAsked(false), []);
  const show = useCallback((since: number, until: number) => {
    setAsked(false);
    apply({ ...CLEAR, period: "candle", since, until }, true);
  }, [apply]);
  return useMemo(() => ({ offered: charts > 0, asked, offer, ask, cancel, show }), [charts, asked, offer, ask, cancel, show]);
}

/** Brings the chart into view, from under a phone's open table or a trader's sheet too, and asks it for the trade's candle. */
function useChartMoment(uncover: () => void) {
  const [moment, setMoment] = useState<ChartMomentRequest | null>(null);
  const show = useCallback((trade: Omit<ChartMomentRequest, "request">) => {
    setMoment(previous => ({ ...trade, request: (previous?.request ?? 0) + 1 }));
    uncover();
  }, [uncover]);
  return [moment, show] as const;
}

/**
 * What a coin page's chart, tabs and trade box share: the filters of its trades, the trade shown on the chart, and the
 * trader who is open. `coin`: Blast has every wallet's whole history of it. `launch`: the launch or sale behind it.
 * `launchedMs`: when that began. `type`: the coin itself, where `coin` is null. `page`: where a link can open on one trade.
 */
export function TradeInspection({ coin, type = coin, launch = null, launchedMs = null, dev, page = null, children }: Readonly<{
  coin: string | null; type?: string | null; launch?: string | null; launchedMs?: number | null; dev: string | null; page?: string | null; children: ReactNode;
}>) {
  const filters = useTradeFilters(launch ?? coin);
  const { trader, loaded, publishLoaded, dismiss, closeTrader, select } = useOpenTrader();
  const [supply, setSupply] = useState<TradeView["supply"]>(undefined);
  const seeSupply = useCallback((next: TradeView["supply"]) => setSupply(held =>
    held && next && held.atoms === next.atoms && held.decimals === next.decimals ? held : next), []);
  const watching = useWatched(), [feed] = useState(feedPlace);
  const [marks, mark] = useState<ChartTraderMarks | null>(null);
  const table = useTableDock();
  const { showChart } = table;
  const [beside, place] = useState(false);
  const uncover = useCallback(() => {
    if (!beside) dismiss();
    showChart();
  }, [beside, dismiss, showChart]);
  const [moment, show] = useChartMoment(uncover);
  const candles = useChartCandles(filters.apply, uncover);
  const { wallets, profile } = useOwnTrader();
  const following = useFollowedTraders();
  const { wallets: listed } = useSmartMoney(true);
  const smart = useMemo(() => new Set(listed?.flatMap(({ wallet }) => wallet?.toLowerCase() ?? [])), [listed]);
  const audience = useMemo(() => ({
    mine: profile ? new Set([...wallets, profile.callsign]) : wallets, following, smart, dev: dev?.toLowerCase() ?? null,
  }), [wallets, profile, following, smart, dev]);
  const view = useMemo(() => ({ ...filters, ...watching, audience, coin, type, launch, launchedMs, page, feedPlace: feed, trader, loaded, publishLoaded, closeTrader, mark, supply, seeSupply }),
    [filters, watching, audience, coin, type, launch, launchedMs, page, feed, trader, loaded, publishLoaded, closeTrader, supply, seeSupply]);
  const inspect = useMemo(() => ({ address: trader?.address ?? "", select }), [trader, select]);
  const side = useMemo(() => ({
    panel: trader ? <TraderSidePanel key={trader.address} trader={trader} /> : null, place, close: dismiss,
  }), [trader, dismiss]);
  return <InspectWallet value={inspect}><TradeViewContext value={view}><ShowOnChart value={show}>
    <ChartCandles value={candles}><ChartMoment value={moment}><ChartTrader value={trader ? marks : null}><CoinSidePanel value={side}>
      <CoinTableDock value={table}>{children}</CoinTableDock>
      <TraderWindow trader={beside ? null : trader} close={closeTrader} />
    </CoinSidePanel></ChartTrader></ChartMoment></ChartCandles>
  </ShowOnChart></TradeViewContext></InspectWallet>;
}

/** The same trader as a sheet, where no trade box stands beside the chart. */
function TraderWindow({ trader, close }: Readonly<{ trader: OpenTrader | null; close: () => void }>) {
  // The sheet still says who it was while it slides away.
  const [last, setLast] = useState(trader);
  if (trader && trader !== last) setLast(trader);
  const shown = trader ?? last;
  return <KitWindow open={trader !== null} onOpenChange={open => { if (!open) close(); }}>
    {shown && <KitWindowPopup title={<TraderName trader={shown} />}><TraderBody key={shown.address} trader={shown} /></KitWindowPopup>}
  </KitWindow>;
}
