"use client";

import { useQueries } from "@tanstack/react-query";
import { useState } from "react";

import { atomsValue } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { isSmallBalance } from "@blast/core/modules/social/portfolio/small-balance.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { sameCoin } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { assetQuery, isFirstRead } from "#web/components/launchpad/trade/orders/order-asset.ts";
import { orderList, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { useMarketFigures } from "#web/components/launchpad/trade/orders/order-store.ts";
import type { useOpenOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { capOf, useCoinMarkets } from "../coin-home/use-coin-markets.ts";
import { cashCoinOf, holdingUsd } from "../app-home/desktop/desktop-home-model.ts";
import { typeSymbol } from "../coins/coin-display.ts";
import { usePositionPreferences } from "../profile/use-marked-holdings.ts";
import { type BoardItem, type BoardItems, keptRanks, type OrderUnits, type Ranked, sumOf, type Unit } from "./board-model.ts";
import { coinRates, dearestFirst, walletParts } from "./trade-money.ts";
import type { TradePortfolio } from "./TradeWallet.tsx";

export type BoardCoin = Readonly<{ type: string; symbol: string; name: string | null; icon: string | null; iconPending: boolean }>;

const typeOf = (type: string) => coinKey(type) ?? type;
const isCash = (type: string) => type === SUI_COIN_TYPE || type === USDC_COIN_TYPE;
const listed = (type: string) => createQuoteOf(type) ?? coreCoin(type);

/** The items by the rank each had when it came. See `keptRanks`. */
function useRanked(items: readonly Readonly<{ item: BoardItem; rank: number | null }>[]): readonly BoardItem[] {
  const [held, setHeld] = useState<Ranked | null>(null);
  const next = keptRanks(held, items.map(({ item, rank }) => ({ id: item.id, rank })));
  if (next !== held) setHeld(next);
  const places = new Map(next.ids.map((id, place) => [id, place]));
  return items.map(({ item }) => item).sort((a, b) => places.get(a.id)! - places.get(b.id)!);
}

/** What every coin on the board is called and worth, from one read of all their markets. */
function useBoardCoins(types: readonly string[], holdings: ReadonlyMap<string, PortfolioCoin>, suiUsd: number | null, charted: string | null) {
  const { market, isOld, failed: pricesFailed, retry: retryPrices } = useCoinMarkets(types.map((coinType) => ({ coinType, symbol: "" })), types.length > 0);
  // The coin on the chart has one price on the page: the chart's.
  const live = useMarketFigures(charted);
  const rates = coinRates([...holdings.values()], suiUsd);
  const unnamed = types.filter((type) => !listed(type) && !market(type) && !holdings.has(type));
  const assets = useQueries({ queries: unnamed.map(assetQuery) }, useAppQueryClient());

  const read = (type: string) => {
    const row: HomeCoin | undefined = market(type);
    const held = holdings.get(type);
    const known = listed(type);
    const asset = assets[unnamed.indexOf(type)];
    return { row, held, known, asset };
  };
  const coinOf = (type: string): BoardCoin => {
    const { row, held, known, asset } = read(type);
    return {
      type, symbol: known?.symbol ?? row?.symbol ?? held?.symbol ?? asset?.data?.symbol ?? typeSymbol(type),
      name: known?.name ?? row?.name ?? held?.name ?? null,
      icon: row?.icon_url ?? held?.icon_url ?? asset?.data?.iconUrl ?? null,
      iconPending: asset !== undefined && isFirstRead(asset),
    };
  };
  const unitOf = (type: string): Unit | null => {
    const { row, held, known, asset } = read(type);
    const decimals = known?.decimals ?? row?.decimals ?? held?.decimals ?? asset?.data?.decimals;
    return decimals == null ? null : { symbol: coinOf(type).symbol, decimals };
  };
  const usdOf = (type: string): number | null => {
    if (live && type === charted && live.quoteUsd) return live.quotePerToken * live.quoteUsd;
    const priced = isCash(type) ? null : Number(market(type)?.price_usd ?? 0);
    return priced || (rates.get(type)?.usd ?? null);
  };
  const orderUnits = (order: Order): OrderUnits => {
    const units = { asset: unitOf(order.asset), quote: unitOf(order.quote) };
    if (live && order.asset === charted && sameCoin(live.quote.coinType, order.quote)) return { ...units, price: live.quotePerToken, cap: live.cap };
    const [usd, quoteUsd] = [usdOf(order.asset), usdOf(order.quote)];
    return { ...units, price: usd && quoteUsd ? usd / quoteUsd : null, cap: capOf(market(order.asset)), old: isOld(order.asset) || isOld(order.quote) };
  };
  /** The market cap a coin has now. */
  const capNow = (type: string) => (live && type === charted ? live.cap : null) ?? capOf(market(type));
  /** What atoms of a coin are worth now. */
  const worthOf = (atoms: bigint, type: string): number | null => {
    const unit = unitOf(type), usd = usdOf(type);
    const amount = unit && atomsValue(atoms, unit.decimals);
    return amount === null || usd === null ? null : amount * usd;
  };
  return { market, pricesFailed, retryPrices, coinOf, usdOf, capNow, orderUnits, worthOf };
}

type Orders = Pick<ReturnType<typeof useOpenOrders>, "data" | "isError" | "dataUpdatedAt">;

/** The SUI and USDC to trade with, and what waits in presales: the rest of the wallet's total. */
function restOf({ state }: TradePortfolio): readonly Readonly<{ item: BoardItem; usd: number | null; amount: string | null }>[] {
  if (state.status !== "ready") return [];
  const { wallet } = state.summary;
  const presales = walletParts(state)?.presales ?? 0;
  const cash = wallet ? [["sui", SUI_COIN_TYPE, wallet.sui], ["usdc", USDC_COIN_TYPE, wallet.usdc]] as const : [];
  return [
    ...cash.filter(([, , { units }]) => units > 0).map(([pay, type, coin]) => ({
      item: { id: type, kind: "cash" as const, coinType: type, order: null }, usd: coin.usd, amount: cashCoinOf(pay, coin, false).amount ?? null,
    })),
    ...(presales > 0 ? [{ item: { id: "presales", kind: "presale" as const, coinType: "", order: null }, usd: presales, amount: null }] : []),
  ];
}

type Reads = Readonly<{ orders: Orders; portfolio: TradePortfolio; switching: boolean }>;

/** What the list still waits for, and what stops it. */
function readsOf({ orders: { data, isError }, portfolio: { positions, coins, holdingsMessage }, switching }: Reads) {
  return {
    ordersPending: switching || (data === undefined && !isError),
    /** Also after a good read: what is listed may then be old. */
    ordersFailed: !switching && isError,
    limitsLocked: !switching && data?.limit === null,
    coinsPending: switching || positions === "pending" || (coins === null && positions !== "unavailable"),
    /** Also when the last good list still stands, beside a total that is newer. */
    coinsFailed: !switching && (positions === "unavailable" || (coins !== null && holdingsMessage !== undefined)),
  };
}

/** The wallet's coins without its SUI and USDC, by type. */
const heldCoins = (portfolio: TradePortfolio) => new Map((portfolio.coins ?? []).flatMap((coin) => {
  const type = typeOf(coin.coin_type);
  return isCash(type) ? [] : [[type, coin] as const];
}));

const NONE_HELD: ReturnType<typeof heldCoins> = new Map();

const orderItem = (order: Order): BoardItem => ({ id: order.id, kind: order.kind === "DCA" ? "dca" : "limit", coinType: typeOf(order.asset), order });

/** A list read this long after an order was cancelled is believed when it still has the order. */
const ENDING_MS = 60_000;

/** The orders that were cancelled here and still stand in the list. Their money may be back in the wallet already. */
function useEnding(listedAt: number) {
  const [asked, setAsked] = useState<ReadonlyMap<string, number>>(() => new Map());
  return {
    isEnding: ({ id }: Order) => listedAt < (asked.get(id) ?? -Infinity) + ENDING_MS,
    onEnding: ({ id }: Order) => setAsked((now) => new Map(now).set(id, Date.now())),
  };
}

/** Everything the wallet has in one list, the most money first, in an order that then holds still. */
export function useBoard({ charted, ...reads }: Reads & Readonly<{ /** The coin on the chart. */ charted: string | null }>) {
  const { orders, portfolio, switching } = reads;
  const { hideSmallBalances } = usePositionPreferences();
  const open = switching ? undefined : orders.data;
  const placed = open ? orderList(open.dca, open.limit ?? [], true) : [];
  const held = switching ? NONE_HELD : heldCoins(portfolio);
  const rest = switching ? [] : restOf(portfolio);
  const types = [...new Set([...placed.flatMap(({ asset, quote }) => [asset, quote]).filter((type) => !isCash(type)), ...held.keys()])];
  const coins = useBoardCoins(types, held, portfolio.suiPrice ?? null, charted);

  const { isEnding, onEnding } = useEnding(orders.dataUpdatedAt);
  const waiting = placed.filter((order) => !isEnding(order));
  const inside = (order: Order) => coins.worthOf(order.remaining, typeOf(order.buy ? order.quote : order.asset));
  const valued: readonly Readonly<{ item: BoardItem; usd: number | null }>[] = [
    ...[...held].map(([type, coin]) => ({ item: { id: type, kind: "coin" as const, coinType: type, order: null }, usd: holdingUsd(coin) })),
    ...rest,
    ...placed.map((order) => ({ item: orderItem(order), usd: inside(order) })),
  ];
  const all = useRanked(valued.map(({ item, usd }) => ({ item, rank: usd === null ? null : -usd })));
  const values = new Map(valued.map(({ item, usd }) => [item.id, usd]));
  const small = new Set(all.filter(({ kind, coinType }) => {
    const coin = kind === "coin" ? held.get(coinType) : undefined;
    return coin && isSmallBalance(coin.balance, coin.decimals ?? null, coin.coin_type);
  }));
  // The small coin on the chart keeps its row.
  const items: BoardItems = hideSmallBalances ? all.filter((item) => item.coinType === charted || !small.has(item)) : all;

  return {
    ...coins, items, small: small.size, holdingOf: (type: string) => held.get(type),
    /** What an item is worth now: a coin as it is held, an order by what it still holds. */
    valueOf: ({ id }: BoardItem) => values.get(id) ?? null,
    /** The amount of a cash row: "12.5 SUI". */
    cashOf: (type: string) => rest.find(({ item }) => item.id === type)?.amount ?? null,
    /** What stands in orders, beside the wallet's own total. Null without any. */
    inOrders: waiting.length ? sumOf(waiting.map(inside)) : null,
    /** The money of a cancelled order is on its way back, and in neither figure for sure. */
    ending: waiting.length < placed.length, onEnding,
    ...readsOf(reads),
  };
}

/** The coins the page may open on, the most money first. Undefined while they are read. */
export function openingCoins(orders: Omit<Orders, "dataUpdatedAt">, portfolio: TradePortfolio): readonly string[] | undefined {
  if (orders.data === undefined && !orders.isError) return undefined;
  if (portfolio.positions === "pending" || (portfolio.coins === null && portfolio.positions !== "unavailable")) return undefined;
  const { dca = [], limit = [] } = orders.data ?? {};
  const coins = portfolio.coins ?? [];
  return dearestFirst(coins, orderList(dca, limit ?? [], true), coinRates(coins, portfolio.suiPrice));
}

export type Board = ReturnType<typeof useBoard>;
