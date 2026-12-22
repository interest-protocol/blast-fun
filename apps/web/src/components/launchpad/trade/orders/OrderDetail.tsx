"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PRICE_MAX_POINTS, type PriceWindow } from "@blast/core/web/contracts/prices.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";
import { RangeSlider } from "#web/components/blast-ui/kit/RangeSlider.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { cancelOpenOrder, useRefreshOrders } from "./use-orders.ts";
import { spanText } from "./order-math.ts";
import { useMarketFigures } from "./order-store.ts";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import { fetchPrices } from "#web/components/social/prices/price-client.ts";
import { useAsset } from "./order-asset.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { QuoteAsset } from "../quote-asset.ts";
import { sameCoin } from "./aftermath-orders.ts";
import { orderTitle, limitDistance, marketPoints, orderPrices, type Order, type Point } from "./order-history.ts";
import styles from "./orders.module.css";

const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format;
const priceText = (value: number | null) => value === null ? "—" : chartNumber(value);
const amount = (atoms: bigint, unit: QuoteAsset) => compactFigure(String(atoms), unit.decimals) + " " + unit.symbol;

function useMarket(order: Order) {
  const [window] = useState<PriceWindow>(() => {
    if (order.limit && order.active) return "24h";
    const age = Date.now() - order.created.timestamp;
    return age <= 86_400_000 ? "24h" : age <= 7 * 86_400_000 ? "7d" : "30d";
  });
  return useQuery({
    queryKey: ["order-market", order.asset, order.quote, window],
    queryFn: async ({ signal }) => {
      const result = await fetchPrices({ coins: [order.asset, order.quote], window, points: PRICE_MAX_POINTS }, signal);
      if (!result) throw new Error("Missing prices");
      const history = (coin: string) => result.prices.find(item => sameCoin(item.coin_type, coin));
      const asset = history(order.asset);
      const quote = history(order.quote);
      const direct = asset?.quote && sameCoin(asset.quote.coin_type, order.quote) ? asset.quote : null;
      const price = direct ? Number(direct.price) : Number(asset?.price_usd) / Number(quote?.price_usd);
      const latest = Number.isFinite(price) && price > 0 ? { at: direct?.as_of_ms ?? Math.min(asset?.price_as_of_ms ?? result.clock_ms, quote?.price_as_of_ms ?? result.clock_ms), value: price } : null;
      return { points: marketPoints(asset, quote, order.quote), latest };
    },
    staleTime: 10_000, refetchInterval: order.active ? 15_000 : false, retry: false,
  }, useAppQueryClient());
}

function Tx({ digest }: Readonly<{ digest: string }>) {
  const href = useExplorerUrl("tx", digest);
  return href ? <TransactionLink href={href} /> : <span />;
}

type Prices = ReturnType<typeof orderPrices>;
type PlotProps = Readonly<{
  order: Order; prices: Prices; market: readonly Point[]; selected: number;
  select: (index: number) => void; current: Point | null;
}>;

function plotSeries({ order, prices, market, current }: PlotProps) {
  const { average, fills } = prices;
  const finish = order.limit?.finished;
  const executed = finish && average && ["Filled", "StopLossTriggered"].includes(order.limit?.status ?? "");
  const marks: readonly Point[] = executed ? [{ at: finish.timestamp, value: average }] : fills;
  const end = order.active ? Infinity : finish?.timestamp ?? marks.at(-1)?.at ?? order.created.timestamp;
  const start = order.limit && order.active ? market[0]?.at ?? order.created.timestamp : order.created.timestamp;
  const points = market.filter(point => point.at >= start && point.at <= end);
  const lastPrice = order.active && current && current.at >= (points.at(-1)?.at ?? start) ? current : null;
  if (lastPrice) points.push(lastPrice);
  return { marks, points, lastPrice, start, finish };
}

function chartGeometry(props: PlotProps) {
  const { marks, points, lastPrice, start, finish } = plotSeries(props);
  const { target, average, fills } = props.prices;
  const values = [...points, ...marks].map(point => point.value);
  const guide = target ?? average;
  if (guide) values.push(guide);
  if (points.length < 2 && !fills.length) return null;
  const high = Math.max(...values);
  const low = Math.min(...values);
  const last = Math.max(start, marks.at(-1)?.at ?? 0, points.at(-1)?.at ?? 0, finish?.timestamp ?? 0);
  const x = (at: number) => last === start ? 50 : 5 + 91 * (at - start) / (last - start);
  const y = (value: number) => high === low ? 50 : 90 - 80 * (value - low) / (high - low);
  const line = points.length > 1 ? points : fills;

  const targetY = guide ? y(guide) : 0;
  const marketY = lastPrice ? y(lastPrice.value) : 0;
  return { high, low, targetY, marketY, lastPrice, start, last, marks, x, y, line, guide };
}

function PriceLabels({ target, buy, geometry }: Readonly<{ target: number | null; buy: boolean; geometry: NonNullable<ReturnType<typeof chartGeometry>> }>) {
  const { high, low, lastPrice, targetY, marketY } = geometry;
  if (!target) return <div className={styles.ticks}><span>{priceText(high)}</span><span>{priceText(low)}</span></div>;
  const crowded = lastPrice && Math.abs(marketY - targetY) < 26;
  const above = marketY >= targetY;
  const limitAt = crowded ? above ? Math.min(targetY, 62) : Math.max(38, targetY) : targetY;
  const marketAt = crowded ? above ? Math.min(90, targetY + 28) : Math.max(10, targetY - 28) : marketY;
  return <svg className={styles.labels} aria-hidden="true">
    <text x="100%" y={limitAt + "%"} textAnchor="end" fill="var(--warn)">{buy ? "Buy" : "Sell"} limit<tspan x="100%" dy="1.25em">{priceText(target)}</tspan></text>
    {lastPrice && <text x="100%" y={marketAt + "%"} textAnchor="end" fill="var(--info)">Market<tspan x="100%" dy="1.25em">{priceText(lastPrice.value)}</tspan></text>}
  </svg>;
}

function Plot(props: PlotProps) {
  const { order, prices: { target, fills }, selected, select } = props;
  const geometry = chartGeometry(props);
  if (!geometry) return <small>Price history unavailable</small>;
  const { targetY, marketY, lastPrice, start, last, marks, x, y, line, guide } = geometry;
  const focus = marks[selected];
  function selectAt(svg: SVGSVGElement, clientX: number) {
    if (!fills.length) return;
    const rect = svg.getBoundingClientRect();
    const at = (clientX - rect.left) / rect.width * 100;
    select(fills.reduce((best, fill, i) => Math.abs(x(fill.at) - at) < Math.abs(x(fills[best]!.at) - at) ? i : best, 0));
  }
  return <div className={styles.plot} data-side={order.buy ? "buy" : "sell"}>
    <div className={styles.graph}>
      {fills.length > 1 && <RangeSlider className={styles.scrub} min={1} max={fills.length}
        aria-label={order.buy ? "Select buy" : "Select sale"} value={selected + 1}
        onChange={event => select(Number(event.currentTarget.value) - 1)} />}
      <svg role="img"
        aria-label={order.kind + " price chart. " + marks.length + (order.buy ? " buys" : " sells")}
        onPointerDown={event => selectAt(event.currentTarget, event.clientX)}
        onPointerMove={event => { if (event.buttons === 1) selectAt(event.currentTarget, event.clientX); }}>
        {[10, 30, 50, 70, 90].map(tick => <line key={tick} x2="100%" y1={tick + "%"} y2={tick + "%"} stroke="var(--hair)" />)}
        {guide && <line x2="100%" y1={targetY + "%"} y2={targetY + "%"} stroke={target ? "var(--warn)" : "var(--muted)"} strokeDasharray="4 3" />}
        <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <polyline points={line.map(point => x(point.at) + "," + y(point.value)).join(" ")} fill="none" stroke="var(--ink-2)" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {lastPrice && target && <circle cx={x(lastPrice.at) + "%"} cy={marketY + "%"} r="5" fill="var(--info)" />}
        {marks.map((mark, i) => <circle key={i} cx={x(mark.at) + "%"} cy={y(mark.value) + "%"} r={i === selected ? 11 : marks.length > 20 ? 3 : 6} fill="currentColor" stroke="var(--card)" />)}
        {focus && <text x={x(focus.at) + "%"} y={y(focus.value) + "%"} dy=".35em" textAnchor="middle" fill="var(--card)" fontSize="11" fontWeight="700">{order.limit ? "✓" : selected + 1}</text>}
      </svg>
      <PriceLabels target={target} buy={order.buy} geometry={geometry} />
    </div>
    <div className={styles.axis}><span>{stamp(start)}</span>{last > start && <span>{stamp(last)}</span>}</div>
  </div>;
}

function Cancel({ address, order, reserved }: Readonly<{ address: string; order: Order; reserved: string }>) {
  const { wallet } = useActiveWallet();
  const signer = useActiveTradeSigner();
  const refresh = useRefreshOrders();
  const question = useRef<HTMLDivElement>(null);
  const [state, set] = useState<"idle" | "confirm" | "busy" | "checking" | "failed">("idle");
  useEffect(() => {
    if (state === "confirm" || state === "failed") question.current?.scrollIntoView({ block: "nearest" });
  }, [state]);
  async function cancel() {
    if (signer?.address !== address) return set("failed");
    set("busy");
    try {
      await cancelOpenOrder(signer, order.dca ? "dca" : "limit", order.id);
      set("checking");
    } catch { set("failed"); }
    await refresh(address);
  }
  if (wallet?.address !== address) return <p className={styles.note}>Switch to the order wallet to cancel.</p>;
  if (state === "idle") return <KitButton variant="line" block onClick={() => set("confirm")}>Cancel order</KitButton>;
  if (state === "checking") return <p role="status">Cancellation requested. Check History for the final amount.</p>;
  return <div ref={question}>
    <p role="status">{state === "failed" ? "Cancellation unconfirmed. Check the order before retrying." :
      reserved + " reserved. Unspent funds return to your wallet. Trades can still happen until cancellation."}</p>
    <div className={styles.axis}>
      <KitButton disabled={state === "busy"} onClick={() => set("idle")}>Keep order</KitButton>
      <KitButton danger variant="line" status={state === "busy" ? "busy" : "idle"} onClick={() => void cancel()}>Confirm cancel</KitButton>
    </div>
  </div>;
}

type DetailProps = Readonly<{ order: Order; address: string; asset: QuoteAsset; quote: QuoteAsset }>;

function useExecution(props: DetailProps) {
  const { order, address, asset, quote } = props;
  const { buy, dca, limit, paid, received } = order;
  const prices = orderPrices(order, asset.decimals, quote.decimals);
  const { average, target, fills } = prices;
  const [index, select] = useState<number>();
  const selected = index ?? Math.max(0, fills.length - 1);
  const focus = fills[selected];
  const market = useMarket(order);
  const live = useMarketFigures(order.asset);
  const current = live && sameCoin(live.quote.coinType, order.quote)
    ? { at: live.observed, value: live.quotePerToken } : market.data?.latest ?? null;
  const input = buy ? quote : asset;
  const output = buy ? asset : quote;
  const reserved = amount(order.remaining, input);
  const verb = buy ? "buy" : "sell";
  const done = dca ? dca.overview.totalTrades - dca.overview.tradesRemaining : 0;
  const waiting = limit && order.active;
  const recipient = order.recipient;
  const own = recipient?.toLowerCase() === address.toLowerCase();
  return { ...props, buy, dca, limit, paid, received, prices, average, target, fills, selected, select, focus, market, current, input, output, reserved, verb, done, waiting, recipient, own };
}

type Execution = ReturnType<typeof useExecution>;

function balanceLabel({ active, buy }: Order) {
  if (active) return buy ? "Left to spend" : "Left to sell";
  return buy ? "Unspent" : "Unsold";
}

function Summary({ order, asset, quote, waiting, paid, received, input, output, reserved, buy, dca, done, own, recipient }: Execution) {
  const reservedOnly = waiting && !paid;
  const left = balanceLabel(order);
  const owner = own ? "Your wallet · " : "Other wallet · ";
  return <>
    <div className={styles.identity}>
      <CoinMark coin={{ key: order.asset, ...asset }} size={34} showInitial />
      <div><strong>{orderTitle(order, asset.symbol, quote.symbol)}</strong><small>{stamp(order.created.timestamp)} UTC</small></div>
      <span className={styles.status} data-status={order.status}>{order.status}</span>
    </div>
    <div className={styles.totals}>
      <div><small>{reservedOnly ? "Reserved" : buy ? "Spent" : "Sold"}</small><strong>{reservedOnly ? reserved : amount(paid, input)}</strong></div>
      <span aria-hidden="true">→</span>
      <div><small>{order.active ? "Received so far" : "Received"}</small><strong>{amount(received, output)}</strong></div>
    </div>
    {dca && <div className={styles.axis}>{done} of {dca.overview.totalTrades} {buy ? "buys" : "sales"}
      <progress className={styles.progress} aria-label="Order progress" value={done} max={dca.overview.totalTrades} />
      Every {spanText(dca.overview.intervalMs)}</div>}
    {Boolean(order.remaining) && !reservedOnly && <div className={styles.axis}>{left}<b>{reserved}</b></div>}
    <div className={styles.axis}>Recipient<b>{recipient ? owner + shortAddress(recipient) : "Unknown"}</b></div>
  </>;
}

function SelectedTrade({ buy, verb, focus, selected, fills, asset, quote }: Execution) {
  if (!focus) return null;
  return <>
      <div className={styles.selected}><b>{selected === fills.length - 1 ? "Latest " + verb : (buy ? "Buy " : "Sale ") + (selected + 1)}</b>{stamp(focus.at)}<Tx digest={focus.digest} /></div>
      <div className={styles.axis}><b>{amount(buy ? focus.received : focus.paid, asset)}</b>at {priceText(focus.value)} {quote.symbol} each</div>
  </>;
}

function Chart(execution: Execution) {
  const { buy, order, asset, quote, waiting, current, target, average, dca, verb, market, prices, selected, select } = execution;
  const noTrade = !waiting && order.limit && !average;
  const title = waiting && current && target ? limitDistance(buy, target, current.value) : priceText(average ?? target);
  return <>
    {noTrade ? <b>No trade made</b> : <div className={styles.headline}>
      <div><small>{priceLabel(order)} per {asset.symbol} · {quote.symbol}</small>
        <strong>{title}</strong></div>
      {dca && <b data-side={verb}>● {buy ? "Buys" : "Sales"}</b>}
    </div>}
    {market.isPending ? <SkeletonRows count={4} label="Loading market prices" /> :
      <Plot order={order} prices={prices} selected={selected} select={select} market={market.data?.points ?? []} current={current} />}
    <SelectedTrade {...execution} />
  </>;
}

function priceLabel({ limit, active }: Order) {
  if (!limit) return "Average price";
  return active ? "Price" : "Trade price";
}

function pricesOnChart({ waiting, current, target, market }: Execution) {
  const points = market.data?.points;
  return waiting && current && target && points?.length && current.at >= points[points.length - 1]!.at;
}

function Market(execution: Execution) {
  const { order, limit, current, quote, target, buy, waiting } = execution;
  const labelled = pricesOnChart(execution);
  return <>
    {limit?.finished && <div className={styles.axis}>{order.status} · {stamp(limit.finished.timestamp)}<Tx digest={limit.finished.txnDigest} /></div>}
    {!labelled && <div className={styles.axis}>Market {current ? "· " + stamp(current.at) : ""}<b>{current ? priceText(current.value) + " " + quote.symbol : "Unavailable"}</b></div>}
    {!labelled && target && <div className={styles.axis}>{buy ? "Buy" : "Sell"} limit<b>{priceText(target)} {quote.symbol} or {buy ? "less" : "more"}</b></div>}
    {waiting && <small>{buy ? "You can buy at this price or lower." : "You can sell at this price or higher."} Reaching it doesn’t guarantee a trade.{limit?.outputToInputStopLossExchangeRate ? " A stop loss can also trigger a sale." : ""}</small>}
  </>;
}

function Result(props: DetailProps) {
  const execution = useExecution(props);
  const { order, address, reserved, fills, buy, selected, select, quote, input, output, recipient, paid, received, dca } = execution;
  return <div className={styles.detail}>
    <Summary {...execution} />
    <Chart {...execution} />
    <Market {...execution} />
    {order.active && <Cancel address={address} order={order} reserved={reserved} />}
    {fills.length > 0 && <details className={styles.extra}>
      <DisclosureSummary inline>All {fills.length} {buy ? "buys" : "sales"}</DisclosureSummary>
      {fills.map((fill, i) => <div key={fill.digest} className={styles.execution} data-selected={selected === i}>
        <KitButton variant="text" size="lg" onClick={() => select(i)} aria-pressed={selected === i}>
          <span>{i + 1}</span><span>{stamp(fill.at)}<small>{priceText(fill.value)} {quote.symbol}</small></span>
          <span>{amount(fill.received, output)}<small>{amount(fill.paid, input)}</small></span>
        </KitButton>
        <Tx digest={fill.digest} />
      </div>)}
    </details>}
    <details className={styles.extra}>
      <DisclosureSummary inline>Order details</DisclosureSummary>
      <div>Placed {stamp(order.created.timestamp)}<Tx digest={order.created.txnDigest} /></div>
      <div>Recipient <b>{recipient ?? "Unknown"}</b></div>
      <div>Allocated <b>{atomsGrouped(order.allocation, input.decimals)} {input.symbol}</b></div>
      <div>Paid <b>{atomsGrouped(paid, input.decimals)} {input.symbol}</b></div>
      <div>Received <b>{atomsGrouped(received, output.decimals)} {output.symbol}</b></div>
      {dca?.failed.map(failure => <div key={failure.timestamp}>Missed · {stamp(failure.timestamp)} <b>{failure.reason ?? "Unknown"}</b></div>)}
    </details>
  </div>;
}

export function OrderDetail({ order, address }: Readonly<{ order: Order; address: string }>) {
  const asset = useAsset(order.asset);
  const quote = useAsset(order.quote);
  if (asset.isError || quote.isError) return <><div className={styles.note}>Coin units unavailable
    <KitButton onClick={() => { void asset.refetch(); void quote.refetch(); }}>Retry</KitButton></div>
    {order.active && <Cancel order={order} address={address} reserved="Funds" />}</>;
  if (!asset.data || !quote.data) return <SkeletonRows count={6} label="Loading order" />;
  return <Result address={address} order={order} asset={asset.data} quote={quote.data} />;
}
