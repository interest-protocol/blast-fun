"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PRICE_MAX_POINTS, PRICE_WINDOW_MS, type PriceWindow } from "@blast/core/web/contracts/prices.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";
import { RangeSlider } from "#web/components/blast-ui/kit/RangeSlider.tsx";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { ensureCredential, useRefreshOrders } from "./use-orders.ts";
import { capText, everySpan } from "./order-math.ts";
import { usePageMarket } from "./order-store.ts";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { fetchPrices } from "#web/components/social/prices/price-client.ts";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import { useAsset } from "./order-asset.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { QuoteAsset } from "../quote-asset.ts";
import { cancelOrder, OrderServiceError, sameCoin } from "./aftermath-orders.ts";
import { capScale, chartSpan, orderTitle, limitDistance, marketPoints, orderPrices, pointsAround, pricesAsCaps, quoteRates, tradedAt, tradeMarks, type Order, type OrderPrices, type Point, type TradeMark } from "./order-history.ts";
import styles from "./orders.module.css";

const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format;
/** `named`: the ticker beside its mark, on the figures the window is about. */
const marked = (figure: string, { symbol, coinType, iconUrl }: QuoteAsset, named = false) => <CoinAmount named={named} amount={figure} symbol={symbol} coinType={coinType} iconUrl={iconUrl} />;
const amount = (atoms: bigint, unit: QuoteAsset, named?: boolean) => marked(compactFigure(String(atoms), unit.decimals) ?? "—", unit, named);
const exact = (atoms: bigint, unit: QuoteAsset) => marked(atomsGrouped(atoms, unit.decimals), unit);

/** When the order's own story ends: its last trade, or the moment it finished; null while it is open. */
function orderEnd({ active, limit, fills, created }: Order) {
  return active ? null : Math.max(created.timestamp, limit?.finished?.timestamp ?? 0, fills.at(-1)?.at ?? 0);
}

/** An open limit shows the last day; every other chart shows the order with the market around it. */
function orderSpan(order: Order, now: number) {
  if (order.limit && order.active) return { from: now - PRICE_WINDOW_MS["24h"], to: now };
  return chartSpan(order.created.timestamp, orderEnd(order) ?? now, now, order.fills);
}

function useMarket(order: Order) {
  const [window] = useState<PriceWindow>(() => {
    const now = Date.now();
    const age = now - orderSpan(order, now).from;
    return age <= PRICE_WINDOW_MS["24h"] ? "24h" : age <= PRICE_WINDOW_MS["7d"] ? "7d" : "30d";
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
      return { points: marketPoints(asset, quote, order.quote), latest, rates: quoteRates(quote) };
    },
    staleTime: 10_000, refetchInterval: order.active ? 15_000 : false, retry: false,
  }, useAppQueryClient());
}

function Tx({ digest }: Readonly<{ digest: string }>) {
  const href = useExplorerUrl("tx", digest);
  return href ? <TransactionLink href={href} /> : <span />;
}

/** A figure as the order window writes it: a market cap on the coin's own page, else a price. */
type Figure = (value: number | null) => string;
type PlotProps = Readonly<{
  order: Order; prices: OrderPrices; market: readonly Point[]; selected: number;
  select: (index: number) => void; current: Point | null; now: number;
  figure: Figure;
  /** "Market cap" or "NOGAS price in SUI": what the chart is a chart of. */
  measure: string;
}>;

/** The chart in words, for someone who cannot see it: what it shows, and each figure drawn on it. */
function plotWords({ order: { buy }, prices: { target, average }, figure, measure }: PlotProps, trades: number, current: Point | null) {
  const count = `${trades} ${buy ? "buy" : "sale"}${trades === 1 ? "" : "s"}`;
  return [
    `${measure} chart`,
    ...(trades > 0 ? [count + (average ? `, average ${figure(average)}` : "")] : []),
    ...(target ? [`${buy ? "Buy" : "Sell"} limit ${figure(target)} or ${buy ? "lower" : "higher"}`] : []),
    ...(current ? [`Now ${figure(current.value)}`] : []),
  ].join(". ");
}

function plotSeries({ order, prices, market, current, now }: PlotProps) {
  const { average, fills } = prices;
  const finish = order.limit?.finished;
  const traded = tradedAt(order);
  const marks: readonly Point[] = traded !== null && average ? [{ at: traded, value: average }] : fills;
  const span = orderSpan(order, now);
  // An open order's chart runs on past the moment the window opened.
  const points = pointsAround(market, order.active ? { from: span.from, to: Math.max(span.to, market.at(-1)?.at ?? 0) } : span);
  // A coin younger than the span starts at its first price, never in empty space.
  const start = order.limit && order.active ? points[0]?.at ?? order.created.timestamp : Math.min(order.created.timestamp, points[0]?.at ?? Infinity);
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
  const line = points.length > 1 ? points : fills;
  // One trade alone draws an empty box with a dot in it (Jose, 2026-12-23): it is told in words below.
  if (line.length < 2) return null;
  const high = Math.max(...values);
  const low = Math.min(...values);
  const last = Math.max(start, marks.at(-1)?.at ?? 0, points.at(-1)?.at ?? 0, finish?.timestamp ?? 0);
  const x = (at: number) => last === start ? 50 : 5 + 91 * (at - start) / (last - start);
  const y = (value: number) => high === low ? 50 : 90 - 80 * (value - low) / (high - low);

  const targetY = guide ? y(guide) : 0;
  const marketY = lastPrice ? y(lastPrice.value) : 0;
  return { high, low, targetY, marketY, lastPrice, start, last, marks, x, y, line, guide };
}

function PriceLabels({ target, buy, figure, geometry }: Readonly<{ target: number | null; buy: boolean; figure: Figure; geometry: NonNullable<ReturnType<typeof chartGeometry>> }>) {
  const { high, low, lastPrice, targetY, marketY } = geometry;
  if (!target) return <div className={styles.ticks}><span>{figure(high)}</span><span>{figure(low)}</span></div>;
  const crowded = lastPrice && Math.abs(marketY - targetY) < 26;
  const above = marketY >= targetY;
  const limitAt = crowded ? above ? Math.min(targetY, 62) : Math.max(38, targetY) : targetY;
  const marketAt = crowded ? above ? Math.min(90, targetY + 28) : Math.max(10, targetY - 28) : marketY;
  // A label is two lines: the second must not reach the dates under the plot.
  const inside = (at: number) => Math.min(at, 82) + "%";
  return <svg className={styles.labels} aria-hidden="true">
    <text x="100%" y={inside(limitAt)} textAnchor="end" fill="var(--warn)">{buy ? "Buy" : "Sell"} limit<tspan x="100%" dy="1.25em">{figure(target)}</tspan></text>
    {lastPrice && <text x="100%" y={inside(marketAt)} textAnchor="end" fill="var(--info)">Market<tspan x="100%" dy="1.25em">{figure(lastPrice.value)}</tspan></text>}
  </svg>;
}

/** "2", or "2–4" for trades that share a mark. */
const tradeNumbers = ({ first, last }: TradeMark) => (first === last ? String(first + 1) : `${first + 1}–${last + 1}`);

/** The mark of the trade told below the chart, where that trade was, wide enough for its numbers. */
function FocusMark({ x, y, label }: Readonly<{ x: number; y: number; label: string }>) {
  const width = Math.max(22, 10 + 7 * label.length);
  return <svg x={x + "%"} y={y + "%"} overflow="visible">
    <rect x={-width / 2} y="-11" width={width} height="22" rx="11" fill="currentColor" stroke="var(--card)" strokeWidth="2.5" />
    <text dy=".35em" textAnchor="middle" fill="var(--card)" fontSize="11" fontWeight="700">{label}</text>
  </svg>;
}

function Plot(props: PlotProps) {
  const { order, prices: { target, fills }, selected, select, figure } = props;
  const [size, setSize] = useState({ width: 280, height: 160 });
  const measure = useCallback((svg: SVGSVGElement) => {
    const observer = new ResizeObserver(([entry]) => setSize(entry!.contentRect));
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  const geometry = chartGeometry(props);
  if (!geometry) return null;
  const { targetY, marketY, lastPrice, start, last, marks, x, y, line, guide } = geometry;
  const places = marks.map((mark) => ({ x: x(mark.at), y: y(mark.value) }));
  const placed = tradeMarks(places, size);
  const focus = placed.find(({ first, last }) => first <= selected && selected <= last);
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
      <svg role="img" ref={measure}
        aria-label={plotWords(props, marks.length, lastPrice)}
        onPointerDown={event => selectAt(event.currentTarget, event.clientX)}
        onPointerMove={event => { if (event.buttons === 1) selectAt(event.currentTarget, event.clientX); }}>
        {[10, 30, 50, 70, 90].map(tick => <line key={tick} x2="100%" y1={tick + "%"} y2={tick + "%"} stroke="var(--hair)" />)}
        {guide && <line x2="100%" y1={targetY + "%"} y2={targetY + "%"} stroke={target ? "var(--warn)" : "var(--muted)"} strokeDasharray="4 3" />}
        <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <polyline points={line.map(point => x(point.at) + "," + y(point.value)).join(" ")} fill="none" stroke="var(--ink-2)" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {lastPrice && target && <circle cx={x(lastPrice.at) + "%"} cy={marketY + "%"} r="5" fill="var(--info)" />}
        {placed.map((mark) => mark !== focus && <circle key={mark.first} cx={mark.x + "%"} cy={mark.y + "%"} r="6" fill="currentColor" stroke="var(--card)" strokeWidth="2.5" />)}
        {focus && <FocusMark {...places[selected]!} label={order.limit ? "✓" : tradeNumbers(focus)} />}
      </svg>
      <PriceLabels target={target} buy={order.buy} figure={figure} geometry={geometry} />
    </div>
    <div className={styles.axis}><span>{stamp(start)}</span>{last > start && <span>{stamp(last)}</span>}</div>
  </div>;
}

/** Ends an open order after a second press. `reserved`: what comes back to the wallet. `onEnding`: the order is on its way out, or may be. */
export function CancelOrder({ address, order, reserved, word = "Cancel order", onEnding }: Readonly<{ address: string; order: Order; reserved: ReactNode; word?: string; onEnding?: () => void }>) {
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
    let asked = false;
    try {
      const credential = await ensureCredential(signer);
      asked = true;
      await cancelOrder(order.dca ? "dca" : "limit", address, credential, order.id);
      set("checking");
      onEnding?.();
    } catch (error) {
      set("failed");
      // Asked for, and the answer got lost.
      if (asked && !(error instanceof OrderServiceError && error.status < 500)) onEnding?.();
    }
    await refresh(address);
  }
  if (wallet?.address !== address) return <p className={styles.note}>Switch to the order wallet to cancel.</p>;
  if (state === "idle") return <KitButton block onClick={() => set("confirm")}>{word}</KitButton>;
  if (state === "checking") return <p role="status">Cancellation requested. Check History for the final amount.</p>;
  return <div ref={question}>
    <p role="status">{state === "failed" ? "Cancellation unconfirmed. Check the order before retrying." :
      <>{reserved} reserved. Unspent funds return to your wallet. Trades can still happen until cancellation.</>}</p>
    <div className={styles.axis}>
      <KitButton disabled={state === "busy"} onClick={() => set("idle")}>Keep order</KitButton>
      <KitButton danger loading={state === "busy"} onClick={() => void cancel()}>Confirm cancel</KitButton>
    </div>
  </div>;
}

type DetailProps = Readonly<{ order: Order; address: string; asset: QuoteAsset; quote: QuoteAsset }>;

/** The order beside its market in one measure: market caps on the coin's own page, else prices. */
function useFigures(order: Order, prices: OrderPrices, market: ReturnType<typeof useMarket>["data"]) {
  const page = usePageMarket(order.asset, order.quote);
  const points = market?.points ?? [];
  if (!page) return { prices, points, current: market?.latest ?? null, inCap: false };
  const scale = capScale(order, market?.rates ?? { points: [], span: 0 }, page);
  const caps = pricesAsCaps(order, prices, scale);
  const plotted = points.flatMap(({ at, value, rate }) => {
    const cap = scale(value, at, rate);
    return cap === null ? [] : [{ at, value: cap }];
  });
  // Without the dollar rates of those days, the chart stays in the quote coin rather than go empty.
  if (!caps || (points.length > 1 && plotted.length < 2)) return { prices, points, current: { at: page.observed, value: page.quotePerToken }, inCap: false };
  return {
    prices: caps,
    points: plotted,
    current: { at: page.observed, value: page.cap },
    inCap: true,
  };
}

function useExecution(props: DetailProps) {
  const { order, address, asset, quote } = props;
  const { buy, dca, limit, paid, received } = order;
  const market = useMarket(order);
  const { prices, points, current, inCap } = useFigures(order, orderPrices(order, asset.decimals, quote.decimals), market.data);
  const figure: Figure = (value) => value === null ? "—" : inCap ? capText(value) : chartNumber(value);
  const { average, target, fills } = prices;
  const [index, select] = useState<number>();
  const selected = index ?? Math.max(0, fills.length - 1);
  const focus = fills[selected];
  const [now] = useState(Date.now);
  const input = buy ? quote : asset;
  const output = buy ? asset : quote;
  const reserved = amount(order.remaining, input, true);
  const verb = buy ? "buy" : "sell";
  const done = dca ? dca.overview.totalTrades - dca.overview.tradesRemaining : 0;
  const waiting = limit && order.active;
  const recipient = order.recipient;
  const own = recipient?.toLowerCase() === address.toLowerCase();
  return { ...props, now, buy, dca, limit, paid, received, prices, points, average, target, fills, selected, select, focus, market, current, input, output, reserved, verb, done, waiting, recipient, own, figure, inCap };
}

type Execution = ReturnType<typeof useExecution>;

function balanceLabel({ active, buy }: Order) {
  if (active) return buy ? "Left to spend" : "Left to sell";
  return buy ? "Unspent" : "Unsold";
}

function recipientLabel(recipient: string | undefined, own: boolean) {
  if (!recipient) return "Recipient";
  return own ? "To your wallet" : "To another wallet";
}

function Summary({ order, asset, quote, waiting, paid, received, input, output, reserved, buy, dca, done, own, recipient }: Execution) {
  const reservedOnly = waiting && !paid;
  const left = balanceLabel(order);
  return <>
    <div className={styles.identity}>
      <CoinMark coin={{ key: order.asset, ...asset }} size={34} />
      <div><strong>{orderTitle(order, asset.symbol, quote.symbol)}</strong><small>{stamp(order.created.timestamp)} UTC</small></div>
      <span className={styles.status} data-status={order.status}>{order.status}</span>
    </div>
    <div className={styles.totals}>
      <div><small>{reservedOnly ? "Reserved" : buy ? "Spent" : "Sold"}</small><strong>{reservedOnly ? reserved : amount(paid, input, true)}</strong></div>
      <span aria-hidden="true">→</span>
      <div><small>{order.active ? "Received so far" : "Received"}</small><strong>{amount(received, output, true)}</strong></div>
    </div>
    {/* One trade, already made, has no schedule left to follow. */}
    {dca && !(done === 1 && dca.overview.totalTrades === 1) && <div className={styles.axis}>{done} of {dca.overview.totalTrades} {buy ? "buys" : "sales"}
      <progress className={styles.progress} aria-label="Order progress" value={done} max={dca.overview.totalTrades} />
      Every {everySpan(dca.overview.intervalMs)}</div>}
    {Boolean(order.remaining) && !reservedOnly && <div className={styles.axis}>{left}<b>{reserved}</b></div>}
    <div className={styles.axis}>{recipientLabel(recipient, own)}
      {recipient ? <CopyAddress inline title value={recipient} name={shortAddress(recipient)} copyLabel="Copy recipient address" /> : <b>Unknown</b>}</div>
  </>;
}

function SelectedTrade({ buy, verb, focus, selected, fills, asset, quote, figure, inCap }: Execution) {
  if (!focus) return null;
  return <>
      <div className={styles.selected}><b>{selected === fills.length - 1 ? "Latest " + verb : (buy ? "Buy " : "Sale ") + (selected + 1)}</b>{stamp(focus.at)}<Tx digest={focus.digest} /></div>
      <div className={styles.axis}><b>{amount(buy ? focus.received : focus.paid, asset)}</b>at {figure(focus.value)} {inCap ? "market cap" : `${quote.symbol} each`}</div>
  </>;
}

function Chart(execution: Execution) {
  const { buy, order, asset, quote, waiting, current, target, average, dca, verb, market, points, prices, selected, select, now, figure, inCap } = execution;
  const noTrade = !waiting && order.limit && !average;
  const title = waiting && current && target ? limitDistance(buy, target, current.value) : figure(average ?? target);
  return <>
    {noTrade ? <b>No trade made</b> : <div className={styles.headline}>
      <div><small>{inCap ? capLabel(order) : `${priceLabel(order)} per ${asset.symbol} · ${quote.symbol}`}</small>
        <strong>{title}</strong></div>
      {dca && <b data-side={verb}>● {buy ? "Buys" : "Sales"}</b>}
    </div>}
    {market.isPending ? <SkeletonRows count={4} label="Loading market prices" /> :
      <Plot order={order} prices={prices} selected={selected} select={select} market={points} current={current} now={now} figure={figure}
        measure={inCap ? "Market cap" : `${asset.symbol} price in ${quote.symbol}`} />}
    {market.isError && !market.data && <div className={styles.note}>Price chart couldn’t load <KitButton onClick={() => void market.refetch()}>Try again</KitButton></div>}
    <SelectedTrade {...execution} />
  </>;
}

function priceLabel({ limit, active }: Order) {
  if (!limit) return "Average price";
  return active ? "Price" : "Trade price";
}

function capLabel({ limit, active }: Order) {
  if (!limit) return "Average market cap";
  return active ? "Market cap" : "Market cap at the trade";
}

function pricesOnChart({ waiting, current, target, points }: Execution) {
  return waiting && current && target && points.length && current.at >= points[points.length - 1]!.at;
}

/** Where the market is now, and the limit itself, unless the chart above already names them. */
function Now(execution: Execution) {
  const { points, current, quote, target, buy, figure, inCap } = execution;
  if (pricesOnChart(execution)) return null;
  const unit = inCap ? "" : ` ${quote.symbol}`;
  const read = current ? ` · ${stamp(current.at)}` : "";
  return <>
    <div className={styles.axis}>{inCap ? "Market cap now" : `Market${read}`}<b>{current ? figure(current.value) + unit : "Unavailable"}</b></div>
    {target !== null && points.length < 2 && <div className={styles.axis}>{buy ? "Buy" : "Sell"} limit<b>{figure(target)}{unit} or {buy ? "less" : "more"}</b></div>}
  </>;
}

function Market(execution: Execution) {
  const { order, limit, waiting, inCap } = execution;
  return <>
    {limit?.finished && <div className={styles.axis}>{order.status} · {stamp(limit.finished.timestamp)}<Tx digest={limit.finished.txnDigest} /></div>}
    <Now {...execution} />
    {waiting && <small>Reaching {inCap ? "this market cap" : "this price"} doesn’t guarantee a trade</small>}
  </>;
}

function Result(props: DetailProps) {
  const execution = useExecution(props);
  const { order, address, reserved, fills, buy, selected, select, quote, input, output, paid, received, dca, market, waiting, figure, inCap } = execution;
  return <div className={styles.detail}>
    <Summary {...execution} />
    {/* A past price needs its own day's rate before it can be read as a market cap. */}
    {market.isPending && !waiting ? <SkeletonRows count={6} label="Loading market prices" /> : <>
      <Chart {...execution} />
      <Market {...execution} />
    </>}
    {order.active && <CancelOrder address={address} order={order} reserved={reserved} />}
    {/* One trade is already told in full above; a list starts at two. */}
    {fills.length > 1 && <details className={styles.extra}>
      <DisclosureSummary inline>All {fills.length} {buy ? "buys" : "sales"}</DisclosureSummary>
      {fills.map((fill, i) => <div key={fill.digest} className={styles.execution} data-selected={selected === i}>
        <KitButton variant="text" size="lg" onClick={() => select(i)} aria-current={selected === i || undefined}>
          <span>{i + 1}</span><span>{stamp(fill.at)}<small>{figure(fill.value)} {inCap ? "market cap" : quote.symbol}</small></span>
          <span>{amount(fill.received, output)}<small>{amount(fill.paid, input)}</small></span>
        </KitButton>
        <Tx digest={fill.digest} />
      </div>)}
    </details>}
    <details className={styles.extra}>
      <DisclosureSummary inline>Order details</DisclosureSummary>
      <div>Placed {stamp(order.created.timestamp)}<Tx digest={order.created.txnDigest} /></div>
      <div>Allocated <b>{exact(order.allocation, input)}</b></div>
      <div>Paid <b>{exact(paid, input)}</b></div>
      <div>Received <b>{exact(received, output)}</b></div>
      {dca?.failed.map(failure => <div key={failure.timestamp}>Missed · {stamp(failure.timestamp)} <b>{failure.reason ?? "Unknown"}</b></div>)}
    </details>
  </div>;
}

export function OrderDetail({ order, address }: Readonly<{ order: Order; address: string }>) {
  const asset = useAsset(order.asset);
  const quote = useAsset(order.quote);
  const reads = [asset, quote];
  // A failed read is asked again by itself: the note stays until the answer is there.
  if (reads.some(read => !read.data && read.isFetched)) return <><div className={styles.note}>This order couldn’t load
    <KitButton loading={reads.some(read => read.isFetching)} loadingLabel="Loading order" onClick={() => { for (const read of reads) void read.refetch(); }}>Try again</KitButton></div>
    {order.active && <CancelOrder order={order} address={address} reserved="Funds" />}</>;
  if (!asset.data || !quote.data) return <SkeletonRows count={6} label="Loading order" />;
  return <Result address={address} order={order} asset={asset.data} quote={quote.data} />;
}
