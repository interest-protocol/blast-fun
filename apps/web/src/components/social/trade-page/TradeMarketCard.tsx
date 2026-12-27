"use client";

import { Suspense, useMemo, type ReactNode } from "react";

import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { CoinTerminal } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { Tag } from "#web/components/blast-ui/kit/Tag.tsx";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { ChartCoin, OwnTradeHistory } from "#web/components/charts/kline/chart-coin.ts";
import { GraduationLevel, OrderLevels } from "#web/components/charts/kline/key-levels.ts";
import { WalletTradesProvider } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { ChartPriceLaunch, openingCurvePrice, useChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { DEFAULT_CHART_CONTROLS } from "#web/components/launchpad/chart/chart-model.ts";
import { CoinChart, CompactChartLoading } from "#web/components/launchpad/chart/CoinChart.tsx";
import { CoinPriceCurrencyProvider } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { CoinSounds } from "#web/components/launchpad/chart/CoinSounds.tsx";
import { coinChartOptions } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { useLiveCoin } from "#web/components/launchpad/coin/live-coin.ts";
import { useLiveListening, useLiveScreen, useReportListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { SectionBoundary } from "#web/components/launchpad/primitives/SectionBoundary.tsx";
import type { OpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { useTradedSince } from "#web/components/launchpad/trade-figures.ts";
import { CoinOpenedAtProvider } from "#web/components/presale-pages/coin-opened-at.tsx";

import { MarketPrice, PoolTerminal, QuoteMark, useHomeCoinMarket, useLegacyMarket } from "../bonding/coin-market.tsx";
import { livePriceCursor } from "../bonding/market-facts.ts";
import { rowMarks, type WalletCoinView } from "../coins/coin-model.ts";
import { dollarCoin } from "../coins/swap-model.ts";
import { PoolChart } from "../coins/PoolChartEntry.tsx";
import { limitLines } from "./trade-money.ts";
import styles from "./board.module.css";
import { CoinSwitcher } from "./CoinSwitcher.tsx";
import { CoinTabs } from "./CoinTabs.tsx";
import type { MarketView } from "./trade-market-view.ts";
import { useChartlessPrice } from "./use-pool-price.ts";

type Identity = Readonly<{ coin: WalletCoinView | null; major?: boolean; postQuantum?: string }>;

function MarketIdentity({ coin, major = false, postQuantum }: Identity) {
  if (!coin) return <SkeletonRegion label="Loading coin"><SkeletonBox /></SkeletonRegion>;
  const { coinType, name, symbol, iconUrl } = coin;
  const { verified, community, warning } = rowMarks(coin);
  return <div className={styles.identity} data-coin-identity="">
    <h1><CoinSwitcher name={name}>
      <CoinMark coin={{ key: coinType, coinType, iconUrl, symbol, round: major || coin.round }} detail size={34} />
      <b>{name}</b>{name === symbol ? null : <small>${symbol}</small>}
    </CoinSwitcher></h1>
    <CoinIdentityMarks community={community} coinName={name} postQuantum={postQuantum ?? coinMarks(coinType).postQuantum} verified={verified} />
    {warning ? <Tag title={warning}>Unverified</Tag> : null}
  </div>;
}

/** The card without a market: its chart is on its way, could not be read, or does not exist. */
function MarketFrame({ coin, price, children }: Identity & Readonly<{ price: ReactNode; children: ReactNode }>) {
  return <CoinTerminal activity={null} chart={children} foot={null} identity={<MarketIdentity coin={coin} />} metadata={null} overview={null} price={price} returns={{}} />;
}

const waitingPrice = <MarketPrice read={null} showCurrency={false} units={null} />;
const waitingChart = <CompactChartLoading controls={DEFAULT_CHART_CONTROLS} />;

type CardProps = Readonly<{
  coin: WalletCoinView | null;
  /** Undefined while it is read, null for a coin in no pool Blast follows. */
  view: MarketView | null | undefined;
  /** The read of the coin or of its market failed. */
  retry: (() => unknown) | null;
  /** The curve filled: the coin trades in a pool now. */
  onMoved: () => void;
  expected: ExpectedDeployment | null;
  /** The wallet's open limits, on any coin. */
  limits: OpenOrders["limit"] | undefined;
  /** The wallet whose trades stand beside the chart. */
  address: string | undefined;
  nowMs: number;
}>;

/** The coin page's own chart card: the coin, its market cap and its chart. */
export function TradeMarketCard({ coin, view, retry, ...market }: CardProps) {
  if (view && coin) return <CoinOpenedAtProvider key={view.coinType}><OpenMarket {...market} coin={coin} view={view} /></CoinOpenedAtProvider>;
  if (retry) return <MarketFrame coin={coin} price={null}><ActivityError retry={retry} title="The chart couldn’t load" /></MarketFrame>;
  if (view === null && coin) return <MarketFrame coin={coin} price={null}><EmptyState title={dollarCoin(coin.coinType) ? `${coin.symbol} stays at $1` : `No chart for ${coin.symbol} yet`} /></MarketFrame>;
  return <MarketFrame coin={coin} price={waitingPrice}>{waitingChart}</MarketFrame>;
}

/** The market cap the page's orders wait for, over a form with no chart beside it. */
export function TradeMarketPrice({ coin, view, ...market }: Omit<CardProps, "retry" | "limits" | "address" | "nowMs">) {
  if (!view || !coin) return view === null ? null : waitingPrice;
  return <CoinOpenedAtProvider key={view.coinType}><OpenPrice {...market} coin={coin} view={view} /></CoinOpenedAtProvider>;
}

function OpenPrice(props: OpenProps) {
  const { view: { poolKey, coinType, launch }, expected } = props;
  useChartlessPrice(poolKey, coinType, launch && expected);
  const { price, frame } = useOpenMarket(props);
  return <PriceFrame {...frame}><MarketPrice {...price} /></PriceFrame>;
}

type OpenProps = Pick<CardProps, "onMoved" | "expected"> & Readonly<{ coin: WalletCoinView; view: MarketView }>;

/** The coin's live price, and what turns it into dollars and a market cap. */
function useOpenMarket({ coin, view, onMoved, expected }: OpenProps) {
  const { coinType, poolKey, decimals, quote, launch, major } = view;
  const live = useLiveCoin({
    coin: coinType, pools: poolKey ? [poolKey] : [], expected: launch && expected, onMigration: onMoved,
    enabled: useLiveScreen() && poolKey !== null && (!launch || expected !== null),
  });
  useReportListening(live.live);
  const discovery = useLegacyMarket(coinType, !launch && !major, useLiveListening());
  const market = useHomeCoinMarket(major ? null : coinType, live.stats, { discovery, decimals });
  // A curve nobody has traded stands at its opening price, as on the coin's page. That price needs the launch's curve and source only.
  const traded = useTradedSince(launch && coinType, poolKey, launch?.curve.provenance?.checkpoint ?? null);
  const read = useChartPriceRead(poolKey, null, launch?.launchId, launch ? openingCurvePrice(launch, traded) : undefined);
  const tradeId = livePriceCursor(read);
  // Home's supply is the newer one. A coin it does not list has its launch's own.
  const supply = market.supply == null && view.supply ? view.supply : market.supply;
  const units = {
    coinType, symbol: coin.symbol, iconUrl: coin.iconUrl, memeDecimals: decimals,
    quoteType: quote.coinType, quoteSymbol: quote.symbol, quoteDecimals: quote.decimals,
    quoteMark: <QuoteMark coinKey={markKey(quote.coinType)} coinType={quote.coinType} symbol={quote.symbol} />,
  };
  return {
    live, market, tradeId,
    price: { coinType: major ? null : coinType, quoteType: quote.coinType, units, read, tradeId, showCurrency: false, priced: poolKey !== null },
    frame: { quote, supply, launch: launch && { poolKey, launchId: launch.launchId } },
  };
}

function PriceFrame({ quote, supply, launch, children }: ReturnType<typeof useOpenMarket>["frame"] & Readonly<{ children: ReactNode }>) {
  return <CoinPriceCurrencyProvider quoteSymbol={quote.symbol} quoteType={quote.coinType}>
    <ChartPriceLaunch value={launch}><ChartMarketCapSupply value={supply}>{children}</ChartMarketCapSupply></ChartPriceLaunch>
  </CoinPriceCurrencyProvider>;
}

function OpenMarket({ limits, address, nowMs, ...props }: OpenProps & Pick<CardProps, "limits" | "address" | "nowMs">) {
  const { coin, view, expected } = props;
  const { coinType, poolKey, quote, launch, major, graduation } = view;
  const { live, market, price, frame } = useOpenMarket(props);
  const orders = useMemo(() => limitLines(limits ?? [], coinType, quote.coinType), [limits, coinType, quote.coinType]);
  return <WalletTradesProvider deployer={null} listed={false}>
    <PriceFrame {...frame}>
      <CoinSounds coinType={coinType} poolKey={poolKey} quoteDecimals={quote.decimals} />
      <GraduationLevel value={graduation}>
        <PoolTerminal activity={null} foot={null} metadata={null} overview={null}
          hour={market.hour} launchedMs={market.launchedAt} streamed={live.stats} streamJoining={live.joining}
          identity={<MarketIdentity coin={coin} major={major} postQuantum={market.postQuantum} />}
          price={price}
          chart={<SectionBoundary subject="chart"><OwnTradeHistory value={launch !== null}><ChartCoin value={coinType}>
            <OrderLevels value={orders}>
              <CoinTabs address={address} coin={coin} expected={expected} nowMs={nowMs} supply={frame.supply?.atoms} view={view}><CoinPlot coin={coin} expected={expected} view={view} /></CoinTabs>
            </OrderLevels>
          </ChartCoin></OwnTradeHistory></SectionBoundary>} />
      </GraduationLevel>
    </PriceFrame>
  </WalletTradesProvider>;
}

const markKey = (coinType: string) => coinType === SUI_COIN_TYPE ? "sui" : coinType === USDC_COIN_TYPE ? "usdc" : coinType;

/** A launch's candles run from its curve into its pool; any other coin has its pool's. */
function CoinPlot({ coin, view, expected }: Readonly<{ coin: WalletCoinView; view: MarketView; expected: ExpectedDeployment | null }>) {
  const { launch, poolKey, coinType, decimals, quote } = view;
  if (launch) {
    const chart = coinChartOptions(launch, { expected }, DEFAULT_CHART_CONTROLS);
    if (typeof chart !== "string") return <Suspense fallback={waitingChart}><CoinChart key={coinType} compact {...chart} /></Suspense>;
  } else if (poolKey) {
    return <Suspense fallback={<CompactChartLoading controls={DEFAULT_CHART_CONTROLS} external />}>
      <PoolChart decimals={decimals} initialControls={DEFAULT_CHART_CONTROLS} key={poolKey} poolKey={poolKey} quote={quote} symbol={coin.symbol} />
    </Suspense>;
  }
  return <EmptyState title={`No chart for ${coin.symbol} yet`} />;
}
