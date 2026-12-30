"use client";

import type { QueryState } from "@tanstack/react-query";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { indexedPoolCoin, type ListedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";

import styles from "#web/components/launchpad/chart/Chart.module.css";
import type { ChartPoolRead } from "#web/components/launchpad/chart/chart-client.ts";
import { ChartMarketCapSupply, useChartUnits } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { afterChartSourceRead, busyTape, chartKey, chartRequest, DEFAULT_CHART_CONTROLS, initialChart, LIVE_CHART_CONTROLS, opensOnSeconds, saleOpeningControls, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { savedPoolControls } from "#web/components/launchpad/chart/chart-preferences.ts";
import { ChartView } from "#web/components/launchpad/chart/ChartView.tsx";
import { OPENING_REFRESH_MS } from "#web/components/launchpad/chart/chart-stream.ts";
import { RatedCurrencyProvider } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { openingHistory } from "#web/components/launchpad/chart/chart-context-read.ts";
import { useChartOverview } from "#web/components/launchpad/chart/use-chart-overview.ts";
import { AutomaticChartRange, CandlesOnly } from "#web/components/charts/kline/chart-coin.ts";
import { useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { CoinChartToolsOpen, CoinPageRanges } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { coinPageQuery } from "#web/components/social/coin-home/home-client.ts";
import { useHeldQuoteUsd } from "#web/components/social/prices/use-quote-usd.ts";
import type { MarketPage } from "#web/components/social/coin-home/market-batch.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useCacheValue, useSharedRead } from "#web/lib/query/use-shared-read.ts";
import { candlesAge, candlesAt, currentPoolCandles, EARLY_CANDLES_MS, earlyCandlesKey, edgeCheckpoint, POOL_REFRESH_MS, poolCandlesKey, refreshingRead } from "./pool-candles.ts";
import { saleWatch, type SalePool } from "./sale-pool.ts";

const NO_RETURNS = {};
const ignore = () => {};
const answer = (state: QueryState<ChartPoolRead> | undefined) => state?.data;
const reach = (read: ChartPoolRead) => read.section.provenance?.checkpoint ?? -1;

/**
 * A pool coin's candles in the frame a press draws, before its page answers: a listed coin's, or a graduated sale's, whose
 * pool the pressed list or the coin's own read names. It reads nothing itself: the press asked for the candles, the dollar
 * rate and the coin's figures, and the page's own chart joins the same reads. Until the pool, the rate and the supply
 * are here, `waiting` holds the plot's place. The candles are a picture, so they name no price. It looks at the cache without
 * an observer, which would end the press's reads as the frame goes, before the page has joined them.
 */
export function OpeningPoolChart({ coinType, presaleId, waiting }: Readonly<{ coinType: string; presaleId?: string | null; waiting: ReactNode }>) {
  const [listed] = useState(() => presaleId ? undefined : indexedPoolCoin(coinType));
  return listed ? <ListedOpening coin={listed} waiting={waiting} /> : <SaleOpening coinType={coinType} waiting={waiting} />;
}

function ListedOpening({ coin, waiting }: Readonly<{ coin: ListedPoolCoin; waiting: ReactNode }>) {
  const atoms = useSharedRead<MarketPage, string | null | undefined>(coinPageQuery({ coinType: coin.coinType }).queryKey, (state) => state?.data?.coins[0]?.live_inputs?.circulating_supply);
  return <RatedOpening coin={coin} atoms={atoms ?? null} waiting={waiting} />;
}

function SaleOpening({ coinType, waiting }: Readonly<{ coinType: string; waiting: ReactNode }>) {
  // The page's own read, or a list's next one, can name the pool or a newer supply while the frame is up.
  const sale = useCacheValue(useMemo(() => saleWatch(coinType), [coinType]));
  return sale ? <RatedOpening coin={sale} atoms={sale.supply} waiting={waiting} /> : waiting;
}

type OpeningPool = Pick<SalePool, "poolKey" | "symbol" | "decimals" | "quote"> & Partial<Pick<SalePool, "launchedMs">>;
type OpeningProps = Readonly<{ coin: OpeningPool; waiting: ReactNode }>;

function RatedOpening({ coin, atoms, waiting }: OpeningProps & Readonly<{ atoms: string | null }>) {
  const rate = useHeldQuoteUsd(coin.quote.coinType);
  const supply = useMemo(() => atoms == null ? undefined : { atoms, decimals: coin.decimals }, [atoms, coin.decimals]);
  // As `CoinTerminal` lays the page's chart out: under a desktop's width its tools wait behind a button.
  const narrow = useNarrowCoin();
  // On the page that button is here already, and opens them.
  const tools = useContext(CoinChartToolsOpen);
  return <RatedCurrencyProvider quoteType={coin.quote.coinType} quoteSymbol={coin.quote.symbol} state={{ rate, rateAsOf: null, pending: rate === null, late: false }}>
    <ChartMarketCapSupply value={supply}><CoinChartToolsOpen value={tools ?? (narrow ? false : null)}>
      <CoinPageRanges value={NO_RETURNS}><CandlesOnly value={true}><OpeningPlot coin={coin} waiting={waiting} /></CandlesOnly></CoinPageRanges>
    </CoinChartToolsOpen></ChartMarketCapSupply>
  </RatedCurrencyProvider>;
}

/** The one that reaches further. */
const newer = (own: ChartPoolRead | undefined, early: ChartPoolRead | undefined) => own && early && reach(own) < reach(early) ? early : own ?? early;

/** Whether the pool's newest trades say its page will leave 1 second candles (`decide` there). */
function isQuiet(tape: ChartPoolRead | undefined): boolean {
  return tape !== undefined && !busyTape(tape.page?.liveTrades ?? [], tape.section.provenance?.timestampMs ?? null);
}

/** What the page's own chart opens on: a sale's whole history, or a listed coin's usual range. */
const openingControls = ({ launchedMs }: OpeningPool): ChartControls => launchedMs === undefined ? DEFAULT_CHART_CONTROLS : saleOpeningControls(launchedMs, Date.now());

function OpeningPlot({ coin, waiting }: OpeningProps) {
  const client = useAppQueryClient();
  const { poolKey, symbol, decimals, quote } = coin;
  const [{ controls: opens, chosen, automatic, quiet }] = useState(() => {
    const initial = openingControls(coin);
    const { first, ...saved } = savedPoolControls(poolKey, initial);
    // A new coin stays on 1 second candles. Any other first visit waits for the trades that say whether it is busy.
    return { ...saved, quiet: first && !opensOnSeconds(coin.launchedMs, 0, Date.now()) ? initial : null };
  });
  const tape = useSharedRead(poolCandlesKey(poolKey, LIVE_CHART_CONTROLS), answer);
  const earlyTape = useSharedRead(earlyCandlesKey(poolKey, LIVE_CHART_CONTROLS), answer);
  const controls = quiet && isQuiet(newer(tape, earlyTape)) ? quiet : opens;
  const key = chartKey(controls);
  const own = useSharedRead(poolCandlesKey(poolKey, controls), answer);
  const early = useSharedRead(earlyCandlesKey(poolKey, controls), answer);
  const { quoteUsd, tradeUsd, marketCap, holding, unitChoice } = useChartUnits({ compact: true });
  // The press's own read may have come from a server behind the edge's: the newer candles stay.
  const newest = newer(own, early);
  const { read, late } = useYoung(newest, newest !== currentPoolCandles(client, poolKey, controls));
  const state = useMemo(() => {
    if (!read) return;
    const { section } = refreshingRead(read);
    return afterChartSourceRead(initialChart(key, true), key, "venue", late && section.state === "stale" ? { ...section, reason: "stream-reconnecting" } : section, null);
  }, [read, late, key]);
  // The size the page's chart opens on for this history (`fitOpening` there).
  const { host, overview, fit } = useChartOverview(useRef(false));
  const drawn = state !== undefined && !holding;
  useLayoutEffect(() => {
    const times = drawn && read && !chosen && controls.range === "all" ? openingHistory([refreshingRead(read).section])?.times : undefined;
    if (times?.length) fit(times, controls);
  }, [drawn, read, fit, controls, chosen]);
  // What it drew is what the page's own chart must reach before it names a price, also when that opens on another size.
  useEffect(() => {
    if (drawn && read && reach(read) >= edgeCheckpoint(client, poolKey, controls)) client.setQueryData(earlyCandlesKey(poolKey, controls), read);
  }, [drawn, read, client, poolKey, controls]);
  if (!drawn) return waiting;
  return <AutomaticChartRange value={automatic}><div ref={host} className={styles.chartHost} inert><ChartView
    compact
    source={{ curvePoolKey: null, venuePoolKey: poolKey, migration: null, expected: null, symbol, memeDecimals: decimals, quoteDecimals: quote.decimals, quoteType: quote.coinType, quoteSymbol: quote.symbol }}
    state={state}
    currentPrice={null}
    keepContext
    controls={controls.range === "live" ? controls : overview ?? controls}
    request={chartRequest(controls, candlesAt(read))}
    quoteUsd={quoteUsd}
    tradeUsd={tradeUsd}
    marketCap={marketCap}
    unitChoice={unitChoice}
    hidden={[]}
    pending
    livePreset
    onControls={ignore}
    onToggle={ignore}
    onRefresh={ignore}
  /></div></AutomaticChartRange>;
}

/**
 * The candles while they are young enough to draw. `late` once they have waited for others too long, and the chart says so in
 * view: soon for `replaced` ones, whose read is on its way, and for the press's own once they are old.
 */
function useYoung(read: ChartPoolRead | undefined, replaced: boolean): Readonly<{ read?: ChartPoolRead; late?: boolean }> {
  const [passed, setPassed] = useState<{ read: ChartPoolRead; ended: boolean }>();
  useEffect(() => {
    if (!read) return;
    const age = candlesAge(read);
    const late = setTimeout(() => setPassed({ read, ended: false }), replaced ? OPENING_REFRESH_MS : Math.max(OPENING_REFRESH_MS, POOL_REFRESH_MS - age));
    const end = setTimeout(() => { clearTimeout(late); setPassed({ read, ended: true }); }, EARLY_CANDLES_MS - age);
    return () => { clearTimeout(late); clearTimeout(end); };
  }, [read, replaced]);
  const past = passed?.read === read ? passed : undefined;
  if (read?.section.state !== "available" || past?.ended || candlesAge(read) >= EARLY_CANDLES_MS) return {};
  return { read, late: past !== undefined };
}
