import { useLayoutEffect, useRef } from 'react';
import KLineCoinChart from '#web/components/charts/kline/KLineCoinChart.tsx';
import { useChartOverview } from '#web/components/launchpad/chart/use-chart-overview.ts';

const meta = { title: 'Markets/Chart', parameters: { blastFrame: 'phone' } };
export default meta;

const start = Date.UTC(2026, 10, 21);
function candle(index, open, close) {
  return {
    bucketStart: start + index * 900000,
    open: String(open), close: String(close), high: String(Math.max(open, close)), low: String(Math.min(open, close)),
    volumeQuote: BigInt(1 + Math.abs(close - open)) * 1000000000n, trades: 1,
  };
}

function Chart({ candles }) {
  const inspected = useRef(false);
  const { host, overview, fit } = useChartOverview(inspected);
  useLayoutEffect(() => {
    fit(candles.map(item => item.bucketStart), { interval: '15m', range: 'all' });
  }, [candles, fit]);
  return <div ref={host}>
    <KLineCoinChart sources={[{ source: 'venue', page: { interval: '15m', candles } }]}
      interval={overview?.interval ?? '15m'} label="Example market cap" quoteSymbol="SUI" quoteUsd="1"
      memeDecimals={9} quoteDecimals={9} marketCap latestAvailable traders={false} />
  </div>;
}

const prices = Array.from({ length: 319 }, (_, i) => Math.round(145000 + 17000 * Math.cos(i / 30) + 6200 * Math.cos(i / 7)));
const history = prices.slice(1).map((price, i) => candle(i, prices[i], price));
const sparse = [candle(0, 1210, 1216), candle(1, 1216, 1217), candle(25, 1217, 1210)];

export const OpeningHistory = { render: () => <Chart candles={history} /> };
export const QuietHistory = { render: () => <Chart candles={sparse} /> };

const spike = [candle(0, 3600, 31000), candle(1, 31000, 4000),
  ...Array.from({ length: 60 }, (_, i) => candle(i + 2, 4000 - i * 32, 3968 - i * 32))];

export const LaunchSpike = { render: () => <Chart candles={spike} /> };
