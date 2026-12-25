"use client";

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, ListSwitch, MissingRows, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MoreButton } from "#web/components/blast-ui/MoreRows.tsx";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { typeSymbol } from "#web/components/social/coins/coin-display.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { pastDcaOrders, pastLimitOrders, sameCoin } from "./aftermath-orders.ts";
import { ensureCredential, useOpenOrders, useRefreshOrders } from "./use-orders.ts";
import { lastTrade, orderOutcome, orderPrices, orderList, type Order } from "./order-history.ts";
import { assetQuery, useAsset } from "./order-asset.ts";
import { capText, shortSpan } from "./order-math.ts";
import { usePageMarket } from "./order-store.ts";
import { OrderDetail } from "./OrderDetail.tsx";
import { OrdersFrame } from "./OrdersFrame.tsx";
import { OrdersLine } from "./OrdersLine.tsx";
import { kindViews, ORDER_COLUMNS, ORDER_VIEWS, type OrderView } from "./order-views.ts";
import styles from "./orders.module.css";

const PAGE = 10;

function Panel({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return <KitWindowPopup title={title} wide><div className={styles.body}>{children}</div></KitWindowPopup>;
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

/** A page with a chart and a form of its own: a row takes its coin there, so a button opens the order. */
type Picking = Readonly<{ onPick?: (coinType: string) => void; /** The coin the page is on. */ picked?: string }>;
/** A page that switches between open and past itself. */
type Showing = Readonly<{ showing?: "open" | "past" }>;

function OrderRow({ order, now, onOpen, onPick, picked }: Readonly<{ order: Order; now: number; onOpen: () => void }> & Picking) {
  const { buy, active, kind } = order;
  const { coin, quoteSymbol, amount, prices } = useOrderCoins(order);
  const target = useLimitText(order, prices?.target, quoteSymbol);
  const { at, digest } = lastTrade(order);
  const url = useExplorerUrl("tx", digest);
  const { text, tone, note } = orderOutcome(order);
  const paid = amount(active ? order.remaining : order.paid, !buy);
  const received = amount(order.received, buy);
  const link = url ? <TransactionLink href={url} label={`View the ${coin.symbol} order’s transaction`} /> : null;
  return <CoinRow
    action={onPick ? <OpenOrder order={order} symbol={coin.symbol} onOpen={onOpen} /> : link}
    coin={coin}
    note={active ? received : paid}
    onOpen={onOpen}
    onSelect={onPick && (() => onPick(order.asset))}
    selected={picked !== undefined && sameCoin(picked, order.asset)}
    sub={active ? progress(order, target, now) : <>{kind}{note ? " · " + note : null} · <RowTime at={at} now={now} /></>}
    tag={{ text, tone }}
    value={active ? paid : received}
  />;
}

/** Opens the order where it is cancelled or stopped; nothing ends on this press. */
function OpenOrder({ order: { active, kind }, symbol, onOpen }: Readonly<{ order: Order; symbol: string; onOpen: () => void }>) {
  const word = !active ? "View" : kind === "DCA" ? "Stop" : "Cancel";
  return <KitButton aria-haspopup="dialog" aria-label={`${word} the ${symbol} order`} onClick={onOpen} size="sm" variant="text">{word}</KitButton>;
}

/** The rows' one sheet. It follows its order while it stands, and closes once the order leaves the list. */
function useOrderSheet(address: string, orders: readonly Order[]) {
  const [opened, setOpened] = useState<Readonly<{ order: Order; open: boolean }> | null>(null);
  const live = opened && orders.find(order => order.id === opened.order.id);
  const close = () => setOpened(current => current && { ...current, open: false });
  return {
    open: (order: Order) => setOpened({ order, open: true }),
    sheet: opened ? <KitWindow open={opened.open && !!live} onOpenChange={next => { if (!next) close(); }}
      onOpenChangeComplete={next => { if (!next) setOpened(null); }}>
      <Panel title={opened.order.kind + " order"}><OrderDetail address={address} order={live ?? opened.order} /></Panel>
    </KitWindow> : null,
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
function usePastOrders({ address, coinType, kind }: Scope, enabled: boolean, open: number | undefined) {
  const client = useAppQueryClient();
  const past = (of: Order["kind"]) => ({ enabled: enabled && (!kind || kind === of), staleTime: 15_000, retry: false }) as const;
  const dca = useQuery({ ...past("DCA"), queryKey: ["order-history", address, "dca"], queryFn: ({ signal }) => pastDcaOrders(address, signal) }, client);
  const limits = useQuery({ ...past("Limit"), queryKey: ["order-history", address, "limit"], queryFn: ({ signal }) => pastLimitOrders(address, signal) }, client);
  const previous = useRef(open);
  useEffect(() => {
    if (open === undefined) return;
    if (previous.current !== undefined && previous.current > open) void client.invalidateQueries({ queryKey: ["order-history", address] });
    previous.current = open;
  }, [address, client, open]);
  const reads = [...(kind === "Limit" ? [] : [dca]), ...(kind === "DCA" ? [] : [limits])];
  const failed = reads.filter(query => query.isError);
  return {
    orders: orderList(kind === "Limit" ? [] : dca.data ?? [], kind === "DCA" ? [] : limits.data ?? [], false, coinType).sort((a, b) => lastTrade(b).at - lastTrade(a).at),
    pending: reads.some(query => query.isPending),
    failed: failed.length > 0,
    retry: () => Promise.all(failed.map(query => readAgain(query))),
  };
}

/** Half a minute is close enough for "next in 34m" and "2h ago". */
function useClock() {
  const [start] = useState(Date.now);
  return useNow(start, 30_000);
}

/** `kind`: this kind alone, open and past. */
type Scope = Readonly<{ address: string; coinType?: string; kind?: Order["kind"] }>;

/** Each view's reads as one shape: its orders, whether they are still out, and what failed. */
function useOrderView(scope: Scope, chosen: OrderView | null) {
  const { address, coinType, kind } = scope;
  const open = useOpenOrders(address);
  const all = orderList(open.data?.dca ?? [], open.data?.limit ?? [], true, coinType);
  const of = (kind: Order["kind"]) => all.filter(order => order.kind === kind);
  // Until the trader picks, the view with something in it.
  const view = chosen ?? kind ?? (!of("DCA").length && of("Limit").length ? "Limit" : "DCA");
  const past = usePastOrders(scope, view === "past", open.data ? all.length : undefined);
  if (view === "past") return { view, locked: false, ...past };
  return {
    view, orders: of(view), pending: open.isPending, failed: open.isError, retry: () => readAgain(open),
    locked: view === "Limit" && open.data?.limit === null,
  };
}

const PAGE_VIEWS = { open: null, past: "past" } as const;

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

/** Under the rows: what did not load, and the next ones. */
function OrdersEnd({ stale, retry, more, reading }: Readonly<{ stale: boolean; retry: () => unknown; more: ReturnType<typeof useSearch>["more"]; reading: boolean }>) {
  return <>
    {stale ? <MissingRows text="Some orders could not load." retry={retry} /> : null}
    {more || reading ? <MoreButton loading={reading} onMore={() => more?.()} /> : null}
  </>;
}

/** One wallet's orders: the DCAs running, the limits waiting, then what is over. */
function Orders({ address, coinType, kind, page = false, start = null, showing, ...picking }: Scope & Picking & Showing & Readonly<{ page?: boolean; start?: OrderView | null }>) {
  const [list, set] = useState<ListState>({ view: start, query: "", shown: PAGE, read: PAGE });
  const change = (next: Partial<ListState>) => set(current => ({ ...current, shown: PAGE, ...next }));
  useListContent(page ? "profile:orders" : null, list, set, { restoreOnMount: true });
  // `showing` is the page's own switch, which then decides in place of this list's.
  const read = useOrderView({ address, coinType, kind }, showing ? PAGE_VIEWS[showing] : list.view);
  const { view, orders, pending, failed, retry } = read;
  const { found, more, reading } = useSearch(orders, list, change);
  const now = useClock();
  const { open, sheet } = useOrderSheet(address, orders);
  const stale = failed && orders.length > 0;
  return <>
    <DataList action label="Orders" columns={view === "past" ? ORDER_COLUMNS.past : ORDER_COLUMNS.open} pending={pending || (reading && !found.length)}
      empty={<NoOrders {...read} address={address} page={page} onClear={() => change({ query: "" })} />}
      items={found.slice(0, list.shown)} itemKey={order => order.id} row={order => <OrderRow now={now} onOpen={() => open(order)} order={order} {...picking} />}
      search={coinType ? undefined : { placeholder: "Search orders", value: list.query, onChange: pending ? undefined : text => change({ query: text }) }}
      filter={showing ? undefined : <ListSwitch aria-label="Orders shown" items={kind ? kindViews(kind) : ORDER_VIEWS} value={view} onValueChange={next => change({ view: next, read: PAGE })} />}
      end={stale || more || reading ? <OrdersEnd more={more} reading={reading} retry={retry} stale={stale} /> : undefined} />
    {sheet}
  </>;
}

/** Opens a wallet's orders, or one coin's past ones: the coin page lists what is open beside its button. */
function OrdersPanel({ address, coinType, trigger }: Scope & Readonly<{ trigger: ReactElement }>) {
  const [open, setOpen] = useState(false);
  return <KitWindow open={open} onOpenChange={setOpen}>
    <KitWindowTrigger render={trigger} />
    {open && <Panel title={coinType ? typeSymbol(coinType) + " orders" : "Orders"}><Orders coinType={coinType} address={address} start={coinType ? "past" : null} /></Panel>}
  </KitWindow>;
}

/** "2 open", or "2+ open" while the limit orders wait for the wallet's signature to be read. */
function openNote(data: ReturnType<typeof useOpenOrders>["data"], failed: boolean): string | null {
  if (failed) return data ? "Could not refresh" : "Could not load";
  if (!data) return null;
  const count = orderList(data.dca, data.limit ?? [], true).length;
  if (data.limit) return count + " open";
  return count ? count + "+ open" : null;
}

/** The portfolio's one line: how many orders are open. A read that failed is tried again inside. */
function DrawerOrders({ address }: Readonly<{ address: string }>) {
  const { data, isError } = useOpenOrders(address);
  return <OrdersPanel address={address} trigger={<OrdersLine note={openNote(data, isError)} />} />;
}

export default function OrderBook({ coinType, address, drawer, kind, ...picking }: Partial<Scope> & Picking & Showing & Readonly<{ drawer?: boolean }>) {
  const { amountsHidden } = useShellPrefs();
  const current = useActiveWallet(!address && !amountsHidden);
  if (amountsHidden) return <small>Amounts hidden</small>;
  if (coinType && address) return <OrdersPanel address={address} coinType={coinType} trigger={<KitButton size="sm" variant="text">History</KitButton>} />;
  if (kind && address) return <Orders key={address + kind} address={address} kind={kind} {...picking} />;
  const wallet = address ?? current.wallet?.address;
  if (wallet) return drawer ? <DrawerOrders key={wallet} address={wallet} /> : <Orders page key={wallet} address={wallet} />;
  if (current.isPending) return <OrdersFrame />;
  return <OrdersFrame empty={<ActivityError title="Your wallet could not load" retry={() => readAgain(current)} />} />;
}
