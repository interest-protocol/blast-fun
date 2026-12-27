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
import { holdingUsd } from "../app-home/desktop/desktop-home-model.ts";
import { typeSymbol } from "../coins/coin-display.ts";
import { usePositionPreferences } from "../profile/use-marked-holdings.ts";
import { type BoardItem, type BoardKind, type BoardLists, keptRanks, limitAway, type OrderUnits, type Ranked, type Unit } from "./board-model.ts";
import { coinRates, dearestFirst, opensOn } from "./trade-money.ts";
import type { TradePortfolio } from "./TradeWallet.tsx";

export type BoardCoin = Readonly<{ type: string; symbol: string; name: string | null; icon: string | null; iconPending: boolean }>;

const typeOf = (type: string) => coinKey(type) ?? type;
const isCash = (type: string) => type === SUI_COIN_TYPE || type === USDC_COIN_TYPE;
const listed = (type: string) => createQuoteOf(type) ?? coreCoin(type);

/** The rank each list had when its items came. See `keptRanks`. */
function useRanked(items: readonly Readonly<{ item: BoardItem; rank: number | null }>[]): readonly BoardItem[] {
  const [held, setHeld] = useState<Ranked | null>(null);
  const next = keptRanks(held, items.map(({ item, rank }) => ({ id: item.id, rank })));
  if (next !== held) setHeld(next);
  const places = new Map(next.ids.map((id, place) => [id, place]));
  return items.map(({ item }) => item).sort((a, b) => places.get(a.id)! - places.get(b.id)!);
}

/** What every coin on the board is called and worth, from one read of all their markets. */
function useBoardCoins(types: readonly string[], holdings: ReadonlyMap<string, PortfolioCoin>, suiUsd: number | null, charted: string | null) {
  const { market } = useCoinMarkets(types.map((coinType) => ({ coinType, symbol: "" })), types.length > 0);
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
    return { ...units, price: usd && quoteUsd ? usd / quoteUsd : null, cap: capOf(market(order.asset)) };
  };
  /** The market cap a coin has now. */
  const capNow = (type: string) => (live && type === charted ? live.cap : null) ?? capOf(market(type));
  /** What atoms of a coin are worth now. */
  const worthOf = (atoms: bigint, type: string): number | null => {
    const unit = unitOf(type), usd = usdOf(type);
    const amount = unit && atomsValue(atoms, unit.decimals);
    return amount === null || usd === null ? null : amount * usd;
  };
  return { market, coinOf, usdOf, capNow, orderUnits, worthOf };
}

type Orders = Pick<ReturnType<typeof useOpenOrders>, "data" | "isError">;

/** Every order and coin of the wallet, each list in an order that holds still. */
export function useBoard({ orders, portfolio, switching, charted }: Readonly<{ orders: Orders; portfolio: TradePortfolio; switching: boolean; /** The coin on the chart. */ charted: string | null }>) {
  const { hideSmallBalances } = usePositionPreferences();
  const open = switching ? undefined : orders.data;
  const placed = open ? orderList(open.dca, open.limit ?? [], true) : [];
  const held = new Map((switching ? null : portfolio.coins)?.flatMap((coin) => {
    const type = typeOf(coin.coin_type);
    return isCash(type) ? [] : [[type, coin] as const];
  }));
  const types = [...new Set([...placed.flatMap(({ asset, quote }) => [asset, quote]).filter((type) => !isCash(type)), ...held.keys()])];
  const coins = useBoardCoins(types, held, portfolio.suiPrice ?? null, charted);

  const orderItem = (kind: BoardKind) => (order: Order) => ({ id: order.id, kind, coinType: typeOf(order.asset), order });
  const dca = useRanked(placed.filter(({ kind }) => kind === "DCA").map((order) => ({ item: orderItem("dca")(order), rank: -order.created.timestamp })));
  const limit = useRanked(placed.filter(({ kind }) => kind === "Limit").map((order) => ({ item: orderItem("limit")(order), rank: limitAway(order, coins.orderUnits(order)) })));
  const all = useRanked([...held].map(([type, coin]) => {
    const usd = holdingUsd(coin);
    return { item: { id: type, kind: "coin", coinType: type, order: null }, rank: usd === null ? null : -usd };
  }));
  const small = new Set(all.filter(({ coinType }) => {
    const coin = held.get(coinType)!;
    return isSmallBalance(coin.balance, coin.decimals ?? null, coin.coin_type);
  }));
  // The small coin on the chart keeps its row.
  const lists: BoardLists = { dca, limit, coin: hideSmallBalances ? all.filter((item) => item.coinType === charted || !small.has(item)) : all };

  return {
    ...coins, lists, small: small.size, holdingOf: (type: string) => held.get(type),
    /** What a list still waits for, and what stops it. */
    ordersPending: switching || (open === undefined && !orders.isError),
    /** Also after a good read: what is listed may then be old. */
    ordersFailed: !switching && orders.isError,
    limitsLocked: open?.limit === null,
    coinsPending: switching || portfolio.positions === "pending" || (portfolio.coins === null && portfolio.positions !== "unavailable"),
    coinsFailed: !switching && portfolio.positions === "unavailable",
  };
}

/** The coins the page may open on, in the board's order: DCAs, limits, then holdings. Undefined while they are read. */
export function openingCoins(orders: Orders, portfolio: TradePortfolio): readonly string[] | undefined {
  if (orders.data === undefined && !orders.isError) return undefined;
  if (portfolio.positions === "pending" || (portfolio.coins === null && portfolio.positions !== "unavailable")) return undefined;
  const { dca = [], limit = [] } = orders.data ?? {};
  const placed = orderList(dca, limit ?? [], true).sort((a, b) => Number(b.kind === "DCA") - Number(a.kind === "DCA") || b.created.timestamp - a.created.timestamp);
  return [...placed.map(({ asset }) => typeOf(asset)).filter(opensOn), ...dearestFirst(portfolio.coins ?? [])];
}

export type Board = ReturnType<typeof useBoard>;
