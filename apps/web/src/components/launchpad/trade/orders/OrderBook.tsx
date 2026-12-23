"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { typeSymbol } from "#web/components/social/coins/coin-display.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { pastDcaOrders, pastLimitOrders } from "./aftermath-orders.ts";
import { ensureCredential, useOpenOrders, useRefreshOrders } from "./use-orders.ts";
import { orderTitle, orderPrices, orderList, type Order } from "./order-history.ts";
import { assetQuery, useAsset } from "./order-asset.ts";
import { capText } from "./order-math.ts";
import { usePageMarket } from "./order-store.ts";
import { OrderDetail } from "./OrderDetail.tsx";
import styles from "./orders.module.css";

/** Orders shown at once, the rest a page at a time; fewer open ones, so History stays in reach. */
const PAGE = 10;
const OPEN_PAGE = 5;
const kinds = [{ value: "All", label: "History" }, { value: "DCA", label: "DCA" }, { value: "Limit", label: "Limit" }] as const;

function Panel({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  const phone = usePhoneLayout();
  const content = <div className={styles.body}>{children}</div>;
  return phone ? <KitSheetPopup><KitSheetHeader title={title} />{content}</KitSheetPopup>
    : <KitDialogPopup wide solid><KitDialogHeader title={title} />{content}</KitDialogPopup>;
}

function ShowLimits({ address }: Readonly<{ address: string }>) {
  const signer = useActiveTradeSigner();
  const refresh = useRefreshOrders();
  const [state, set] = useState<"idle" | "busy" | "failed">("idle");
  async function show() {
    set("busy");
    try {
      if (signer?.address !== address) return set("failed");
      await ensureCredential(signer);
      await refresh(address);
      set("idle");
    } catch { set("failed"); }
  }
  return <div className={styles.note}>
    {state === "failed" ? "Couldn’t show limits." : "Open limits need a free signature."}
    <KitButton size="sm" variant="text" status={state === "busy" ? "busy" : "idle"} onClick={() => void show()}>Show limits</KitButton>
  </div>;
}

const orderDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function useRowAmounts(order: Order) {
  const { asset, quote } = order;
  const known = (type: string) => createQuoteOf(type) ?? coreCoin(type);
  const assetMetadata = useAsset(asset, !known(asset));
  const quoteMetadata = useAsset(quote, !known(quote));
  const symbol = assetMetadata.data?.symbol ?? typeSymbol(asset);
  const quoteSymbol = quoteMetadata.data?.symbol ?? typeSymbol(quote);
  // The picture its issuer set, as on the coin page; a curated coin's own mark comes from its type.
  const iconUrl = assetMetadata.data?.iconUrl ?? null;
  const units = known(asset) ?? assetMetadata.data;
  const currency = known(quote) ?? quoteMetadata.data;
  const prices = units && currency && orderPrices(order, units.decimals, currency.decimals);
  const amount = (atoms: bigint, type: string) => {
    const unit = type === asset ? units : currency;
    return <CoinAmount amount={(unit && compactFigure(String(atoms), unit.decimals)) ?? "—"} coinType={type}
      symbol={type === asset ? symbol : quoteSymbol} iconUrl={type === asset ? iconUrl : quoteMetadata.data?.iconUrl} />;
  };
  return { symbol, quoteSymbol, iconUrl, amount, prices };
}

/** An open limit in the measure it was set in: "$28.3K market cap" on the coin's page, else its price. */
function useLimitText(order: Order, target: number | null | undefined, quoteSymbol: string) {
  const page = usePageMarket(order.asset, order.quote);
  if (!target || !order.active) return null;
  // It waits for a price in the quote coin, so its cap is today's.
  const cap = page && target * page.cap / page.quotePerToken;
  return cap ? capText(cap) + " market cap" : chartNumber(target) + " " + quoteSymbol;
}

/** `target`: the limit in words, "$28.3K market cap". */
function rowCaption(order: Order, done: number, compact: boolean, target: string | null) {
  if (!order.active) return orderDate.format(order.created.timestamp);
  if (!order.dca) return target ? "At " + target : order.status;
  return done + (compact ? "/" : " of ") + order.dca.overview.totalTrades + (order.buy ? " buys" : " sales");
}

function inputLabel(order: Order) {
  if (order.active) return "Reserved";
  return order.buy ? "Spent" : "Sold";
}

function OrderRow({ order, address, compact }: Readonly<{ order: Order; address: string; compact?: boolean }>) {
  const [open, setOpen] = useState(false);
  const { asset, quote, buy, active, dca } = order;
  const { symbol, quoteSymbol, iconUrl, amount, prices } = useRowAmounts(order);
  const input = buy ? quote : asset;
  const output = buy ? asset : quote;
  const done = dca ? dca.overview.totalTrades - dca.overview.tradesRemaining : 0;
  const caption = rowCaption(order, done, !!compact, useLimitText(order, prices?.target, quoteSymbol));
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger className={styles.row} data-compact={compact || undefined} data-active={active}>
      <CoinMark coin={{ key: asset, coinType: asset, symbol, iconUrl }} size={32} showInitial />
      <span className={styles.name}>
        <strong>{orderTitle(order, symbol, quoteSymbol)}</strong>
        <small><b className={styles.tag}>{order.kind}</b> {caption}</small>
      </span>
      {!compact && <span className={styles.status} data-status={order.status}>{order.status}</span>}
      <span className={styles.money}><small>{inputLabel(order)}</small>
        <strong>{amount(active ? order.remaining : order.paid, input)}</strong></span>
      {!compact && <span className={styles.money}><small>{active ? "Received so far" : "Received"}</small>
        <strong>{amount(order.received, output)}</strong></span>}
      <span className={styles.arrow} aria-hidden="true">›</span>
      {!compact && active && dca && <progress className={styles.progress} aria-label="Order progress" value={done} max={dca.overview.totalTrades} />}
    </KitSheetTrigger>
    {open && <Panel title={order.kind + " order"}><OrderDetail address={address} order={order} /></Panel>}
  </KitSheet>;
}

/** Resolve unlisted tickers only for the current page. Further pages opt in to more metadata reads. */
function useSearch(rows: Order[], search: string, count: number) {
  const unknown = Array.from(new Set(rows.slice(0, count).flatMap(row => [row.asset, row.quote])))
    .filter(type => !coreCoin(type) && !createQuoteOf(type));
  const assets = useQueries({ queries: unknown.map(assetQuery) }, useAppQueryClient());
  const symbols = new Map(unknown.map((type, i) => [type, assets[i]?.data?.symbol]));
  const term = search.trim().toLowerCase();
  return rows.filter(row => [row.asset, row.quote].some(type =>
    (symbols.get(type) ?? typeSymbol(type)).toLowerCase().includes(term)));
}

function History({ address, coinType, version }: Readonly<{ address: string; coinType?: string; version: number }>) {
  const [kind, setKind] = useState<"All" | "DCA" | "Limit">("All");
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(PAGE);
  const client = useAppQueryClient();
  const dca = useQuery({
    queryKey: ["order-history", address, "dca"], queryFn: ({ signal }) => pastDcaOrders(address, signal),
    enabled: kind !== "Limit", staleTime: 15_000, retry: false,
  }, client);
  const limits = useQuery({
    queryKey: ["order-history", address, "limit"], queryFn: ({ signal }) => pastLimitOrders(address, signal),
    enabled: kind !== "DCA", staleTime: 15_000, retry: false,
  }, client);
  const previous = useRef(version);
  useEffect(() => {
    if (previous.current > version) void client.invalidateQueries({ queryKey: ["order-history", address] });
    previous.current = version;
  }, [address, client, version]);
  const reads = [dca, limits].filter(query => query.isEnabled);
  const history = orderList(kind === "Limit" ? [] : dca.data ?? [], kind === "DCA" ? [] : limits.data ?? [], false, coinType);
  const rows = useSearch(history, search, count);
  const loading = reads.some(query => query.isPending);
  const errors = reads.filter(query => query.isError);
  return <>
    <div className={styles.filters}>
      <Seg aria-label="Order history" items={kinds} value={kind} onValueChange={value => { setKind(value); setCount(PAGE); }} />
      {!coinType && <FieldBox size="md" surface="toolbar" className={styles.search}>
        <FieldBoxInput type="search" aria-label="Find a coin in history" placeholder="Coin" value={search}
          onChange={event => { setSearch(event.target.value); }} />
      </FieldBox>}
    </div>
    {!!errors.length && <div className={styles.note}>Some history couldn’t load.
      <KitButton variant="text" size="sm" onClick={() => errors.forEach(query => void query.refetch())}>Retry</KitButton></div>}
    {loading && !rows.length ? <SkeletonRows count={3} label="Loading history" /> :
      rows.slice(0, count).map(order => <OrderRow key={order.id} order={order} address={address} />)}
    {count < history.length && <KitButton variant="text" block onClick={() => setCount(count + PAGE)}>Show more orders</KitButton>}
    {!rows.length && !loading && count >= history.length && !errors.length && <div className={styles.empty}>{search ? "No matching orders" : "No past orders"}</div>}
  </>;
}

type Scope = Readonly<{ address: string; coinType?: string; drawer?: boolean }>;

function Shortcut({ address, coinType }: Scope) {
  const [open, setOpen] = useState(false);
  const label = coinType ? "History" : "All orders";
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger render={<KitButton variant="text" size="sm">{label}</KitButton>}>{label}</KitSheetTrigger>
    {open && <Panel title={coinType ? typeSymbol(coinType) + " orders" : "Orders"}><Orders coinType={coinType} address={address} /></Panel>}
  </KitSheet>;
}

function Orders({ address, coinType, drawer }: Scope) {
  const open = useOpenOrders(address);
  const [count, setCount] = useState(OPEN_PAGE);
  const rows = orderList(open.data?.dca ?? [], open.data?.limit ?? [], true, coinType);
  const locked = open.data?.limit === null;
  return <div className={styles.book}>
    <div className={styles.note}><strong>Open orders{rows.length ? " · " + rows.length : ""}</strong>
      {drawer ? <Shortcut address={address} /> : shortAddress(address)}</div>
    {open.isError && <div className={styles.note}>Open orders couldn’t refresh.
      <KitButton size="sm" variant="text" onClick={() => void open.refetch()}>Retry</KitButton></div>}
    {open.isPending ? <SkeletonRows count={1} label="Loading open orders" /> :
      rows.slice(0, drawer ? 2 : count).map(order => <OrderRow key={order.id} order={order} address={address} compact={drawer} />)}
    {!drawer && count < rows.length && <KitButton variant="text" block onClick={() => setCount(count + PAGE)}>Show {Math.min(PAGE, rows.length - count)} more</KitButton>}
    {locked && <ShowLimits address={address} />}
    {!locked && !rows.length && open.isSuccess && <small>No open orders</small>}
    {!drawer && <History address={address} coinType={coinType} version={rows.length} />}
  </div>;
}

export default function OrderBook({ coinType, address, drawer }: Partial<Scope>) {
  const { amountsHidden } = useShellPrefs();
  const current = useActiveWallet(!address && !amountsHidden);
  if (amountsHidden) return <small>Amounts hidden</small>;
  if (coinType && address) return <Shortcut coinType={coinType} address={address} />;
  if (!address && current.isPending) return <SkeletonRows label="Loading wallet" count={3} />;
  const wallet = address ?? current.wallet?.address;
  return wallet ? <Orders key={wallet} address={wallet} drawer={drawer} />
    : <KitButton onClick={() => void current.refetch()}>Retry wallet</KitButton>;
}
