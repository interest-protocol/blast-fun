"use client";

import { useQueries } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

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
import { isMissing, type OrderSums } from "./wallet-total.ts";
import type { TradePortfolio } from "./TradeWallet.tsx";

export type BoardCoin = Readonly<{ type: string; symbol: string; name: string | null; icon: string | null; iconPending: boolean }>;

const typeOf = (type: string) => coinKey(type) ?? type;
const isCash = (type: string) => type === SUI_COIN_TYPE || type === USDC_COIN_TYPE;
const listed = (type: string) => createQuoteOf(type) ?? coreCoin(type);

/** The items by the rank each had when it came. See `keptRanks`. */
export function useRanked<Item extends Readonly<{ id: string }>>(items: readonly Readonly<{ item: Item; rank: number | null }>[]): readonly Item[] {
  const [held, setHeld] = useState<Ranked | null>(null);
  const next = keptRanks(held, items.map(({ item, rank }) => ({ id: item.id, rank })));
  if (next !== held) setHeld(next);
  const places = new Map(next.ids.map((id, place) => [id, place]));
  return items.map(({ item }) => item).sort((a, b) => places.get(a.id)! - places.get(b.id)!);
}

/** What every coin on the board is called and worth, from one read of all their markets. */
function useBoardCoins(types: readonly string[], holdings: ReadonlyMap<string, PortfolioCoin>, { suiPrice, holdingsMessage, oldPrices }: TradePortfolio, charted: string | null) {
  const { market, isOld, failed: pricesFailed, retry: retryPrices } = useCoinMarkets(types.map((coinType) => ({ coinType, symbol: "" })), types.length > 0);
  // The coin on the chart has one price on the page: the chart's.
  const live = useMarketFigures(charted);
  const rates = coinRates([...holdings.values()], suiPrice);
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
  /** A coin's price, and whether it is of an earlier read: its market's, or the wallet's own where the market has none. */
  const priceOf = (type: string): Readonly<{ usd: number | null; old: boolean }> => {
    if (live && type === charted && live.quoteUsd) return { usd: live.quotePerToken * live.quoteUsd, old: false };
    const priced = isCash(type) ? null : Number(market(type)?.price_usd ?? 0);
    if (priced) return { usd: priced, old: isOld(type) };
    const rate = rates.get(type);
    return rate ? { usd: rate.usd, old: oldPrices.has(type) || (!isCash(type) && holdingsMessage !== undefined) } : { usd: null, old: isOld(type) };
  };
  const usdOf = (type: string) => priceOf(type).usd;
  const orderUnits = (order: Order): OrderUnits => {
    const units = { asset: unitOf(order.asset), quote: unitOf(order.quote) };
    if (live && order.asset === charted && sameCoin(live.quote.coinType, order.quote)) return { ...units, price: live.quotePerToken, cap: live.cap };
    const [own, quote] = [priceOf(order.asset), priceOf(order.quote)];
    return { ...units, price: own.usd && quote.usd ? own.usd / quote.usd : null, cap: capOf(market(order.asset)), old: own.old || quote.old };
  };
  /** The market cap a coin has now. */
  const capNow = (type: string) => (live && type === charted ? live.cap : null) ?? capOf(market(type));
  /** What atoms of a coin are worth now. */
  const worthOf = (atoms: bigint, type: string): number | null => {
    const unit = unitOf(type), usd = usdOf(type);
    const amount = unit && atomsValue(atoms, unit.decimals);
    return amount === null || usd === null ? null : amount * usd;
  };
  return { market, pricesFailed, retryPrices, coinOf, usdOf, priceOf, capNow, orderUnits, worthOf };
}

type Orders = Pick<ReturnType<typeof useOpenOrders>, "data" | "isError" | "dataUpdatedAt">;

/** The SUI and USDC to trade with, and what waits in presales: the rest of the wallet's total. */
function restOf({ state, coinsCash, coinsPresales }: TradePortfolio): readonly Readonly<{ item: BoardItem; usd: number | null; amount: string | null; more?: boolean }>[] {
  if (state.status !== "ready") return [];
  // Both of the same read as the coins, or money that moved from one to another stands in both.
  const wallet = coinsCash ?? state.summary.wallet;
  const presales = coinsPresales ?? { usd: walletParts(state)?.presales ?? 0, more: false };
  const cash = wallet ? [["sui", SUI_COIN_TYPE, wallet.sui], ["usdc", USDC_COIN_TYPE, wallet.usdc]] as const : [];
  return [
    ...cash.filter(([, , { units }]) => units > 0).map(([pay, type, coin]) => ({
      item: { id: type, kind: "cash" as const, coinType: type, order: null }, usd: coin.usd, amount: cashCoinOf(pay, coin, false).amount ?? null,
    })),
    ...(presales.usd > 0 || presales.more ? [{ item: { id: "presales", kind: "presale" as const, coinType: "", order: null }, usd: presales.usd || null, amount: null, more: presales.more }] : []),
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

/** How long after an order moved a wallet read knows of it. */
const SETTLE_MS = 5_000;

type Seen = Readonly<{ owner: string | undefined; listedAt: number; left: ReadonlyMap<string, bigint>; /** When a list first had less in it than the one before. */ movedAt: number }>;

/** An order is gone, or holds less than it did. */
const hasLess = (now: Seen["left"], before: Seen["left"]) => [...before].some(([id, had]) => (now.get(id) ?? -1n) < had);

/** What left an order (it ended, was cancelled or traded) is in the wallet, but not in the last read of it: reads it again, and says so until then. */
function useMoneyBack(orders: readonly Order[] | undefined, listedAt: number, { address: owner, summaryUpdatedAt, coinsCash, coinsUpdatedAt, retryHoldings }: TradePortfolio): boolean {
  const [seen, setSeen] = useState<Seen | null>(null);
  if (orders && (seen?.owner !== owner || seen?.listedAt !== listedAt)) {
    const left = new Map(orders.map(({ id, remaining }) => [id, remaining]));
    const before = seen?.owner === owner ? seen : null;
    setSeen({ owner, listedAt, left, movedAt: before && hasLess(left, before.left) ? listedAt : before?.movedAt ?? 0 });
  }
  const knownAt = seen?.movedAt ? seen.movedAt + SETTLE_MS : 0;
  const waits = orders !== undefined && seen?.owner === owner && (coinsCash ? Math.min(summaryUpdatedAt, coinsUpdatedAt) : summaryUpdatedAt) < knownAt;
  const read = useEffectEvent(retryHoldings);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => read(), Math.max(0, knownAt - Date.now()));
    return () => clearTimeout(timer);
  }, [waits, knownAt]);
  return waits;
}

type Waiting = Readonly<{ usd: number | null; price: Readonly<{ usd: number | null; old: boolean }> }>;

/** What stands in orders, beside the wallet's own total. Null without any. `old`: something in it is counted at an old price. */
const insideSum = (waiting: readonly Waiting[]) => waiting.length ? { ...sumOf(waiting.map(({ usd }) => usd)), old: waiting.some(({ price }) => price.usd !== null && price.old) } : null;

/** All of the wallet and its orders was read and has a price: of anything less a share would be too big. */
function isWhole(state: TradePortfolio["state"], rest: ReturnType<typeof restOf>, reads: ReturnType<typeof readsOf> & OrderSums): boolean {
  if (state.status !== "ready" || state.summary.total_usd === null) return false;
  return !reads.coinsPending && !reads.coinsFailed && !isMissing(reads) && !rest.some(({ more }) => more);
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
  const coins = useBoardCoins(types, held, portfolio, charted);

  const { isEnding, onEnding } = useEnding(orders.dataUpdatedAt);
  const onItsWay = useMoneyBack(open && placed, orders.dataUpdatedAt, portfolio);
  const waiting = placed.filter((order) => !isEnding(order));
  const insideType = (order: Order) => typeOf(order.buy ? order.quote : order.asset);
  const inside = (order: Order) => coins.worthOf(order.remaining, insideType(order));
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

  const ending = waiting.length < placed.length || onItsWay;
  const list = readsOf(reads);

  const inOrders = insideSum(waiting.map((order) => ({ usd: inside(order), price: coins.priceOf(insideType(order)) })));

  return {
    ...coins, items, /** Also what the list leaves out as small. */ all, small: small.size, holdingOf: (type: string) => held.get(type),
    /** What an item is worth now: a coin as it is held, an order by what it still holds. */
    valueOf: ({ id }: BoardItem) => values.get(id) ?? null,
    /** What it adds to the total: nothing sure while an order's money may be back in the wallet already. */
    addsOf: ({ id, order }: BoardItem) => order && (orders.isError || isEnding(order)) ? null : values.get(id) ?? null,
    /** Something in it has no price, beside what it is worth: only of the presales, which are many in one row. */
    hasMore: ({ id }: BoardItem) => rest.some(({ item, usd, more }) => item.id === id && usd !== null && more === true),
    /** The amount of a cash row: "12.5 SUI". */
    cashOf: (type: string) => rest.find(({ item }) => item.id === type)?.amount ?? null,
    inOrders,
    whole: isWhole(portfolio.state, rest, { ...list, inOrders, ending }),
    /** Money that left an order is on its way back, and in neither figure for sure. */
    ending, onEnding,
    ...list,
    /** With nothing else in the wallet, money on its way back is waited for: it is not empty. */
    coinsPending: list.coinsPending || (ending && !all.length && !list.coinsFailed),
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
