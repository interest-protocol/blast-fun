"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, ListSwitch, MissingRows, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MoreButton } from "#web/components/blast-ui/MoreRows.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { typeSymbol } from "#web/components/social/coins/coin-display.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { pastDcaOrders, pastLimitOrders } from "./aftermath-orders.ts";
import { ensureCredential, useOpenOrders, useRefreshOrders } from "./use-orders.ts";
import { lastTrade, orderOutcome, orderPrices, orderList, type Order } from "./order-history.ts";
import { assetQuery, useAsset } from "./order-asset.ts";
import { capText, shortSpan } from "./order-math.ts";
import { usePageMarket } from "./order-store.ts";
import { OrderDetail } from "./OrderDetail.tsx";
import { OrdersFrame } from "./OrdersFrame.tsx";
import { ORDER_COLUMNS, ORDER_VIEWS, type OrderView } from "./order-views.ts";
import styles from "./orders.module.css";

const PAGE = 10;

function Panel({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  const phone = usePhoneLayout();
  const content = <div className={styles.body}>{children}</div>;
  return phone ? <KitSheetPopup><KitSheetHeader title={title} />{content}</KitSheetPopup>
    : <KitDialogPopup wide solid><KitDialogHeader title={title} />{content}</KitDialogPopup>;
}

/** Limits stay private to the wallet until it signs once in this browser. */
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
  return <EmptyState compact role={state === "failed" ? "alert" : "status"} title={state === "failed" ? "Limits could not load" : "Sign once to see your limits"}
    action={<KitButton size="sm" status={state === "busy" ? "busy" : "idle"} onClick={() => void show()}>{state === "failed" ? "Try again" : "Show limits"}</KitButton>}>
    A free signature. Nothing leaves your wallet.
  </EmptyState>;
}

const known = (type: string) => createQuoteOf(type) ?? coreCoin(type);

function useOrderCoins(order: Order) {
  const { asset, quote } = order;
  const assetMetadata = useAsset(asset, !known(asset));
  const quoteMetadata = useAsset(quote, !known(quote));
  const symbol = assetMetadata.data?.symbol ?? typeSymbol(asset);
  const quoteSymbol = quoteMetadata.data?.symbol ?? typeSymbol(quote);
  const units = known(asset) ?? assetMetadata.data;
  const currency = known(quote) ?? quoteMetadata.data;
  /** "12.5 SUI", in the coin that was paid or the one that came back. */
  const amount = (atoms: bigint, ofAsset: boolean) => {
    const unit = ofAsset ? units : currency;
    const figure = unit && compactFigure(String(atoms), unit.decimals);
    return figure ? figure + " " + (ofAsset ? symbol : quoteSymbol) : NO_VALUE;
  };
  return {
    // The picture its issuer set, as on the coin page; a curated coin's own mark comes from its type.
    coin: { type: asset, symbol, icon: assetMetadata.data?.iconUrl ?? null },
    quoteSymbol, amount,
    prices: units && currency && orderPrices(order, units.decimals, currency.decimals),
  };
}

/** An open limit in the measure it was set in: "$28.3K market cap" on the coin's page, else its price. */
function useLimitText(order: Order, target: number | null | undefined, quoteSymbol: string) {
  const page = usePageMarket(order.asset, order.quote);
  if (!target || !order.active) return null;
  // It waits for a price in the quote coin, so its cap is today's.
  const cap = page && target * page.cap / page.quotePerToken;
  return cap ? capText(cap) + " market cap" : chartNumber(target) + " " + quoteSymbol;
}

/** How far an open order is: "2 of 5 · next in 34m", "At $28.3K market cap". */
function progress({ dca, status }: Order, target: string | null, now: number) {
  if (!dca) return target ? "At " + target : status;
  const { totalTrades, tradesRemaining, nextTrade } = dca.overview;
  const next = nextTrade && nextTrade.timestamp > now ? " · next in " + shortSpan(nextTrade.timestamp - now) : "";
  return totalTrades - tradesRemaining + " of " + totalTrades + next;
}

function OrderRow({ order, now, onOpen }: Readonly<{ order: Order; now: number; onOpen: () => void }>) {
  const { buy, active, kind } = order;
  const { coin, quoteSymbol, amount, prices } = useOrderCoins(order);
  const target = useLimitText(order, prices?.target, quoteSymbol);
  const { at, digest } = lastTrade(order);
  const url = useExplorerUrl("tx", digest);
  const { text, tone, note } = orderOutcome(order);
  const paid = amount(active ? order.remaining : order.paid, !buy);
  const received = amount(order.received, buy);
  return <CoinRow
    action={url ? <TransactionLink href={url} label={`View the ${coin.symbol} order’s transaction`} /> : null}
    coin={coin}
    note={active ? received : paid}
    onOpen={onOpen}
    sub={active ? progress(order, target, now) : <>{kind}{note ? " · " + note : null} · <RowTime at={at} now={now} /></>}
    tag={{ text, tone }}
    value={active ? paid : received}
  />;
}

/** The rows' one sheet. It follows its order while it stands, and closes once the order leaves the list. */
function useOrderSheet(address: string, orders: readonly Order[]) {
  const [opened, setOpened] = useState<Readonly<{ order: Order; open: boolean }> | null>(null);
  const live = opened && orders.find(order => order.id === opened.order.id);
  const close = () => setOpened(current => current && { ...current, open: false });
  return {
    open: (order: Order) => setOpened({ order, open: true }),
    sheet: opened ? <KitSheet open={opened.open && !!live} onOpenChange={next => { if (!next) close(); }}
      onOpenChangeComplete={next => { if (!next) setOpened(null); }}>
      <Panel title={opened.order.kind + " order"}><OrderDetail address={address} order={live ?? opened.order} /></Panel>
    </KitSheet> : null,
  };
}

const unlisted = (orders: readonly Order[]) => Array.from(new Set(orders.flatMap(row => [row.asset, row.quote]))).filter(type => !known(type));

/** `shown` counts the rows, `read` the orders whose tickers a search knows. */
type ListState = Readonly<{ view: OrderView | null; query: string; shown: number; read: number }>;

/** What a search finds. A press for more shows found orders first, then reads the next unread tickers, a page of coins at a time. */
function useSearch(rows: readonly Order[], { query, shown, read }: ListState, change: (next: Partial<ListState>) => void) {
  const client = useAppQueryClient();
  const near = unlisted(rows.slice(0, read));
  const assets = useQueries({ queries: near.map(assetQuery) }, client);
  const symbols = new Map(near.map((type, i) => [type, assets[i]?.data?.symbol]));
  const term = query.trim().toLowerCase();
  const found = rows.filter(row => [row.asset, row.quote].some(type =>
    (symbols.get(type) ?? typeSymbol(type)).toLowerCase().includes(term)));
  // An order further down whose ticker is still unread may match too.
  const unread = term ? unlisted(rows).filter(type => !symbols.has(type)).slice(0, PAGE) : [];
  const showMore = () => change({ shown: shown + PAGE, read: Math.max(read, shown + PAGE) });
  const readMore = () => {
    const last = unread.at(-1);
    // Room for what the new tickers may match.
    change({ shown: Math.max(shown, found.length + PAGE), read: rows.findIndex(row => row.asset === last || row.quote === last) + 1 });
    return Promise.all(unread.map(type => client.prefetchQuery(assetQuery(type))));
  };
  const further = unread.length > 0 ? readMore : null;
  return { found, reading: term !== "" && assets.some(asset => asset.isLoading), more: found.length > shown ? showMore : further };
}

/** Finished and cancelled orders, read once History is opened and again when an open order ends. */
function usePastOrders(address: string, coinType: string | undefined, enabled: boolean, open: number | undefined) {
  const client = useAppQueryClient();
  const past = { enabled, staleTime: 15_000, retry: false } as const;
  const dca = useQuery({ ...past, queryKey: ["order-history", address, "dca"], queryFn: ({ signal }) => pastDcaOrders(address, signal) }, client);
  const limits = useQuery({ ...past, queryKey: ["order-history", address, "limit"], queryFn: ({ signal }) => pastLimitOrders(address, signal) }, client);
  const previous = useRef(open);
  useEffect(() => {
    if (open === undefined) return;
    if (previous.current !== undefined && previous.current > open) void client.invalidateQueries({ queryKey: ["order-history", address] });
    previous.current = open;
  }, [address, client, open]);
  const failed = [dca, limits].filter(query => query.isError);
  return {
    orders: orderList(dca.data ?? [], limits.data ?? [], false, coinType).sort((a, b) => lastTrade(b).at - lastTrade(a).at),
    pending: dca.isPending || limits.isPending,
    failed: failed.length > 0,
    retry: () => Promise.all(failed.map(query => readAgain(query))),
  };
}

/** Half a minute is close enough for "next in 34m" and "2h ago". */
function useClock() {
  const [start] = useState(Date.now);
  return useNow(start, 30_000);
}

type Scope = Readonly<{ address: string; coinType?: string }>;

/** Each view's reads as one shape: its orders, whether they are still out, and what failed. */
function useOrderView({ address, coinType }: Scope, chosen: OrderView | null) {
  const open = useOpenOrders(address);
  const all = orderList(open.data?.dca ?? [], open.data?.limit ?? [], true, coinType);
  const of = (kind: Order["kind"]) => all.filter(order => order.kind === kind);
  // Until the trader picks, the view with something in it.
  const view = chosen ?? (!of("DCA").length && of("Limit").length ? "Limit" : "DCA");
  const past = usePastOrders(address, coinType, view === "past", open.data ? all.length : undefined);
  if (view === "past") return { view, locked: false, ...past };
  return {
    view, orders: of(view), pending: open.isPending, failed: open.isError, retry: () => readAgain(open),
    locked: view === "Limit" && open.data?.limit === null,
  };
}

const NONE: Readonly<Record<OrderView, Readonly<{ title: string; how: string }>>> = {
  DCA: { title: "No DCA running", how: "Open a coin and pick DCA to trade a little at a time." },
  Limit: { title: "No limits waiting", how: "Open a coin and pick Limit to trade at your price." },
  past: { title: "No past orders", how: "Finished and cancelled orders show here." },
};

type NoOrdersProps = Pick<ReturnType<typeof useOrderView>, "view" | "orders" | "failed" | "retry" | "locked"> & Readonly<{ address: string; page: boolean; onClear: () => void }>;

/** No order to list: limits still to unlock, nothing for the search, a read that failed, or none yet. */
function NoOrders({ address, page, view, orders, failed, retry, locked, onClear }: NoOrdersProps) {
  if (locked) return <ShowLimits address={address} />;
  if (orders.length) return <NoMatches what="orders" onClear={onClear} />;
  if (failed) return <ActivityError title="Orders could not load" retry={retry} />;
  const { title, how } = NONE[view];
  return page ? <EmptyActivity title={title}>{how}</EmptyActivity> : <EmptyState compact title={title} />;
}

/** One wallet's orders: the DCAs running, the limits waiting, then what is over. */
function Orders({ address, coinType, page = false, start = null }: Scope & Readonly<{ page?: boolean; start?: OrderView | null }>) {
  const [list, set] = useState<ListState>({ view: start, query: "", shown: PAGE, read: PAGE });
  const change = (next: Partial<ListState>) => set(current => ({ ...current, shown: PAGE, ...next }));
  useListContent(page ? "profile:orders" : null, list, set, { restoreOnMount: true });
  const read = useOrderView({ address, coinType }, list.view);
  const { view, orders, pending, failed, retry } = read;
  const { found, more, reading } = useSearch(orders, list, change);
  const now = useClock();
  const { open, sheet } = useOrderSheet(address, orders);
  const stale = failed && orders.length > 0;
  return <>
    <DataList action label="Orders" columns={view === "past" ? ORDER_COLUMNS.past : ORDER_COLUMNS.open} pending={pending || (reading && !found.length)}
      empty={<NoOrders {...read} address={address} page={page} onClear={() => change({ query: "" })} />}
      items={found.slice(0, list.shown)} itemKey={order => order.id} row={order => <OrderRow now={now} onOpen={() => open(order)} order={order} />}
      search={coinType ? undefined : { placeholder: "Search orders", value: list.query, onChange: pending ? undefined : text => change({ query: text }) }}
      filter={<ListSwitch aria-label="Orders shown" items={ORDER_VIEWS} value={view} onValueChange={next => change({ view: next, read: PAGE })} />}
      end={stale || more || reading ? <>
        {stale ? <MissingRows text="Some orders could not load." retry={retry} /> : null}
        {more || reading ? <MoreButton loading={reading} onMore={() => more?.()} /> : null}
      </> : undefined} />
    {sheet}
  </>;
}

function AllOrders({ address, coinType }: Scope) {
  const [open, setOpen] = useState(false);
  const label = coinType ? "History" : "All orders";
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger render={<KitButton variant="text" size="sm">{label}</KitButton>}>{label}</KitSheetTrigger>
    {/* The coin page lists what is open beside this button. */}
    {open && <Panel title={coinType ? typeSymbol(coinType) + " orders" : "Orders"}><Orders coinType={coinType} address={address} start={coinType ? "past" : null} /></Panel>}
  </KitSheet>;
}

/** The portfolio drawer's few newest open orders, over the coins. */
function DrawerOrders({ address }: Readonly<{ address: string }>) {
  const read = useOpenOrders(address);
  const orders = orderList(read.data?.dca ?? [], read.data?.limit ?? [], true);
  const now = useClock();
  const { open, sheet } = useOrderSheet(address, orders);
  // Limits that are not signed for yet are not "none": All orders is where they show.
  const title = orders.length ? "Open orders · " + orders.length : read.isSuccess && read.data.limit !== null ? "No open orders" : "Open orders";
  return <div className={styles.book}>
    <div className={styles.note}><strong>{title}</strong><AllOrders address={address} /></div>
    {read.isError ? <div className={styles.note}>Open orders could not refresh.
      <KitButton size="sm" variant="text" onClick={() => void read.refetch()}>Try again</KitButton></div> : null}
    {read.isPending || orders.length ? <DataList action inset label="Open orders" columns={ORDER_COLUMNS.open} pending={read.isPending}
      items={orders.slice(0, 2)} itemKey={order => order.id} row={order => <OrderRow now={now} onOpen={() => open(order)} order={order} />} /> : null}
    {sheet}
  </div>;
}

export default function OrderBook({ coinType, address, drawer }: Partial<Scope> & Readonly<{ drawer?: boolean }>) {
  const { amountsHidden } = useShellPrefs();
  const current = useActiveWallet(!address && !amountsHidden);
  if (amountsHidden) return <small>Amounts hidden</small>;
  if (coinType && address) return <AllOrders coinType={coinType} address={address} />;
  const wallet = address ?? current.wallet?.address;
  if (wallet) return drawer ? <DrawerOrders key={wallet} address={wallet} /> : <Orders page key={wallet} address={wallet} />;
  if (current.isPending) return <OrdersFrame />;
  return <OrdersFrame empty={<ActivityError title="Your wallet could not load" retry={() => readAgain(current)} />} />;
}
