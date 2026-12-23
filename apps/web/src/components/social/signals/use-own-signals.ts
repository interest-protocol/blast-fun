"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { bxSigned } from "@blast/core/web/format.ts";
import { CLAIMS_PATH } from "#web/components/blast-ui/nav.ts";
import { pastDcaOrders, pastLimitOrders } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { assetQuery } from "#web/components/launchpad/trade/orders/order-asset.ts";
import { lastTrade, orderList, orderOutcome, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { typeSymbol } from "../coins/coin-display.ts";
import type { RewardPayoutView } from "../rewards/rewards-model.ts";
import { useRewards } from "../rewards/use-rewards.ts";
import { amountText, type RateOf } from "./claims-to-do.ts";
import type { SignalItem } from "./signals-model.ts";
import { useRates } from "./use-claims-to-do.ts";

type You = Extract<SignalItem, { own: unknown }>;
/** Orders shown: the latest are news, the rest is on the Orders page. */
const ORDERS = 20;

function rewardItem(payout: RewardPayoutView, rateOf: RateOf): You {
  const rate = rateOf(payout.quoteType);
  const { quote, coin } = payout.amounts;
  const paid = amountText([{ amount: quote, symbol: payout.quoteSymbol }]);
  const coins = amountText([{ amount: coin, symbol: payout.symbol }]);
  // Coins have no price here, so dollars would leave them out.
  const usd = paid && !coins && rate !== null ? bxSigned(quote * rate) : null;
  return {
    group: "you", key: `reward:${payout.key}`, at: payout.atMs, isNew: false,
    own: {
      mark: { key: payout.sourceId, coinType: null, symbol: payout.symbol, icon: payout.iconUrl }, title: "You got paid", line: "Holder rewards",
      value: usd ?? `+${paid || coins}`, note: usd ? paid : paid && coins, tone: "up", href: CLAIMS_PATH,
    },
  };
}

type Unit = Readonly<{ symbol: string; decimals: number; iconUrl?: string | null }>;

function orderItem(order: Order, unitOf: (type: string) => Unit | undefined): You {
  const { asset, quote, buy, dca } = order;
  const figure = (atoms: bigint, type: string) => {
    const unit = unitOf(type);
    const text = unit && compactFigure(String(atoms), unit.decimals);
    return text ? `${text} ${unit.symbol}` : "";
  };
  const paid = figure(order.paid, buy ? quote : asset);
  const trades = dca?.overview.totalTrades;
  return {
    group: "you", key: `order:${order.id}`, at: lastTrade(order).at, isNew: false,
    own: {
      mark: { key: asset, coinType: asset, symbol: unitOf(asset)?.symbol ?? typeSymbol(asset), icon: unitOf(asset)?.iconUrl ?? null },
      title: dca ? "DCA done" : "Limit order filled", line: trades ? `${trades} of ${trades} ${buy ? "buys" : "sells"}` : orderOutcome(order).text,
      value: figure(order.received, buy ? asset : quote), note: paid && `for ${paid}`, tone: null, href: coinPagePath(asset),
    },
  };
}

function useDoneOrders(address: string | null) {
  const client = useAppQueryClient();
  // The Orders page's own reads and freshness: one answer serves both.
  const past = { enabled: address !== null, staleTime: 15_000, retry: false } as const;
  const dca = useQuery({ ...past, queryKey: ["order-history", address, "dca"], queryFn: ({ signal }) => pastDcaOrders(address!, signal) }, client);
  const limits = useQuery({ ...past, queryKey: ["order-history", address, "limit"], queryFn: ({ signal }) => pastLimitOrders(address!, signal) }, client);
  const done = orderList(dca.data ?? [], limits.data ?? [], false).filter(({ status }) => status === "Completed" || status === "Filled");
  return { orders: done.toSorted((a, b) => lastTrade(b).at - lastTrade(a).at).slice(0, ORDERS), pending: address !== null && (dca.isPending || limits.isPending) };
}

const known = (type: string): Unit | undefined => createQuoteOf(type) ?? coreCoin(type) ?? undefined;

/** What happened to the reader's own money, beside what the notifications carry: holder rewards and finished orders. */
export function useOwnSignals(address: string | null) {
  const rewards = useRewards();
  const { orders, pending } = useDoneOrders(address);
  const types = [...new Set(orders.flatMap(({ asset, quote }) => [asset, quote]))].filter(type => !known(type));
  const assets = useQueries({ queries: types.map(assetQuery) }, useAppQueryClient());
  const read = new Map(types.map((type, index) => [type, assets[index]?.data]));
  const payouts = rewards.view?.latest ?? [];
  const rateOf = useRates(payouts.map(({ quoteType }) => quoteType));
  return {
    items: [...payouts.map(payout => rewardItem(payout, rateOf)), ...orders.map(order => orderItem(order, type => known(type) ?? read.get(type)))],
    pending: rewards.status === "loading" || pending,
  };
}
