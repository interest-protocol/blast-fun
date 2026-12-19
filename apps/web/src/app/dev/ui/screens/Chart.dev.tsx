"use client";

import { ChartView } from '#web/components/launchpad/chart/ChartView.tsx';
import { chartRequest, type ChartControls } from '#web/components/launchpad/chart/chart-model.ts';
import type { ChartUnitChoice } from '#web/components/launchpad/chart/chart-market-cap.ts';
import { ChartCoin, CoinPageRanges } from '#web/components/charts/kline/chart-coin.ts';
import { WalletTradesProvider } from '#web/components/launchpad/activity/wallet-trades.tsx';
import { CurrencyContext, type Currency } from '#web/components/blast-ui/blocks/coin/price-currency.ts';
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import KLineCoinChart from '#web/components/charts/kline/KLineCoinChart.tsx';
import { useChartOverview } from '#web/components/launchpad/chart/use-chart-overview.ts';

const start = Date.UTC(2026, 10, 21);
type Candle = ComponentProps<typeof KLineCoinChart>['sources'][number]['page']['candles'][number];

function candle(index: number, open: number, close: number): Candle {
  return {
    bucketStart: start + index * 900000,
    open: String(open), close: String(close), high: String(Math.max(open, close)), low: String(Math.min(open, close)),
    volumeQuote: BigInt(1 + Math.abs(close - open)) * 1000000000n, trades: 1,
  };
}

function Chart({ candles }: Readonly<{ candles: readonly Candle[] }>) {
  const inspected = useRef(false);
  const { host, overview, fit } = useChartOverview(inspected);
  useLayoutEffect(() => {
    fit(candles.map(item => item.bucketStart), { interval: '15m', range: 'all' });
  }, [candles, fit]);
  return <div ref={host}>
    <KLineCoinChart sources={[{ source: 'venue', page: { poolKey: 'example', source: 'venue', venue: 'cetus', interval: '15m', candles, migration: null } }]}
      interval={overview?.interval ?? '15m'} label="Example market cap" quoteSymbol="SUI" quoteUsd="1"
      memeDecimals={9} quoteDecimals={9} marketCap latestAvailable traders={false} />
  </div>;
}

const prices = Array.from({ length: 319 }, (_, i) => Math.round(145000 + 17000 * Math.cos(i / 30) + 6200 * Math.cos(i / 7)));
const history = prices.slice(1).map((price, i) => candle(i, prices[i], price));
const sparse = [candle(0, 1210, 1216), candle(1, 1216, 1217), candle(25, 1217, 1210)];

export const OpeningHistory = () => <Chart candles={history} />;
export const QuietHistory = () => <Chart candles={sparse} />;

const spike = [candle(0, 3600, 31000), candle(1, 31000, 4000),
  ...Array.from({ length: 60 }, (_, i) => candle(i + 2, 4000 - i * 32, 3968 - i * 32))];

export const LaunchSpike = () => <Chart candles={spike} />;

// Keep every toolbar action available while waiting for the first history read.
function CoinToolbar() {
  const [controls, setControls] = useState<ChartControls>({ range: 'all', interval: '1h' });
  const [currency, setCurrency] = useState<Currency>('usd');
  const [unit, setUnit] = useState<ChartUnitChoice['value']>('market-cap');
  return <CurrencyContext value={{ currency, setCurrency, unit: 'USD', quoteType: 'sui', quoteSymbol: 'SUI', rate: '1', quoteUsd: '1', pending: false, reading: false }}>
    <WalletTradesProvider deployer="0x1"><ChartCoin value="demo"><CoinPageRanges value={{}}>
      <ChartView compact keepContext
        source={{ expected: null, curvePoolKey: 'blast_curve:0x1', venuePoolKey: null, migration: null, symbol: 'PIP', quoteSymbol: 'SUI', memeDecimals: 9, quoteDecimals: 9 }}
        state={{ key: controls.interval + '|' + controls.range, curve: { state: 'loading' }, venue: null, migration: null }}
        controls={controls} request={chartRequest(controls, start)} hidden={[]} pending={false}
        onControls={setControls} unitChoice={{ value: unit, onChange: setUnit }} onToggle={() => {}} onRefresh={() => {}} />
    </CoinPageRanges></ChartCoin></WalletTradesProvider>
  </CurrencyContext>;
}

export const CoinControls = () => <div data-coin-page=""><CoinToolbar /></div>;
