"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { bxSigned } from "@blast/core/web/format.ts";
import { CLAIMS_PATH } from "#web/components/blast-ui/nav.ts";
import { pastDcaOrders, pastLimitOrders } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { assetQuery } from "#web/components/launchpad/trade/orders/order-asset.ts";
import { lastTrade, orderList, orderOutcome, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { typeSymbol } from "../coins/coin-display.ts";
import { alertLevelText, waits } from "../price-alerts/price-alert-model.ts";
import { usePriceAlerts } from "../price-alerts/use-price-alerts.ts";
import { walletIdentityScope } from "../queries.ts";
import type { RewardPayoutView } from "../rewards/rewards-model.ts";
import { useRewards } from "../rewards/use-rewards.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { amountText, type RateOf } from "./claims-to-do.ts";
import type { SignalItem } from "./signals-model.ts";
import { useRates } from "./use-claims-to-do.ts";

type You = Extract<SignalItem, { own: unknown }>;
/** Orders shown: the latest are news, the rest is on the Orders page. */
const ORDERS = 20;
/** Aftermath answers in about two seconds. Ours: after this long You shows what it has. */
const ANSWER_MS = 10_000;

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

/** A price alert that was reached, for as long as the server lists it. */
function alertItem({ alert_id, set_no, coin, unit, level, direction, reached_ms }: PriceAlert): You {
  return {
    group: "you", key: `alert:${alert_id}:${set_no}`, at: reached_ms!, isNew: false,
    own: {
      mark: { key: coin.coin_type, coinType: coin.coin_type, symbol: coin.symbol, icon: coin.icon_url }, title: "Price alert",
      // Named by what it was set to: since then burned coins may have made another market cap of its price.
      line: `${direction === "above" ? "Rose" : "Fell"} to your ${alertLevelText({ unit, level }, coin.quote_symbol)} ${unit === "market_cap_usd" ? "market cap" : "price"} alert`,
      value: "", tone: null, href: coinPagePath(coin.coin_type),
    },
  };
}

function useDoneOrders(address: string | null) {
  const client = useAppQueryClient();
  // The Orders page's own reads and freshness: one answer serves both.
  const past = { enabled: address !== null, staleTime: 15_000, retry: false } as const;
  const dca = useQuery({ ...past, queryKey: ["order-history", address, "dca"], queryFn: () => pastDcaOrders(address!, AbortSignal.timeout(ANSWER_MS)) }, client);
  const limits = useQuery({ ...past, queryKey: ["order-history", address, "limit"], queryFn: () => pastLimitOrders(address!, AbortSignal.timeout(ANSWER_MS)) }, client);
  const done = orderList(dca.data ?? [], limits.data ?? [], false).filter(({ status }) => status === "Completed" || status === "Filled");
  return {
    orders: done.toSorted((a, b) => lastTrade(b).at - lastTrade(a).at).slice(0, ORDERS),
    pending: address !== null && (dca.isPending || limits.isPending),
    failed: [dca, limits].some(({ isError, data }) => isError && !data),
  };
}

/** Whether a read takes longer than {@link ANSWER_MS}. Another wallet waits anew, and so does `again`. */
function useLate(pending: boolean, address: string | null) {
  const [tries, setTries] = useState(0);
  const [late, setLate] = useState<string | null>(null);
  const wait = `${address}:${tries}`;
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setLate(wait), ANSWER_MS);
    return () => window.clearTimeout(timer);
  }, [pending, wait]);
  return { late: pending && late === wait, again: () => setTries(tries + 1) };
}

const known = (type: string): Unit | undefined => createQuoteOf(type) ?? coreCoin(type) ?? undefined;

type OwnWallet = Readonly<{ wallet: string | null; walletPending: boolean; walletFailed: boolean; walletRetrying: boolean }>;
export const NO_WALLET: OwnWallet = { wallet: null, walletPending: false, walletFailed: false, walletRetrying: false };

/** What happened to the reader's own money, beside what the notifications carry: holder rewards, finished orders and price alerts that were reached. `failed` has the part that answered. */
export function useOwnSignals({ wallet: address, walletPending, walletFailed, walletRetrying }: OwnWallet) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const rewards = useRewards();
  const { orders, ...past } = useDoneOrders(address);
  const types = [...new Set(orders.flatMap(({ asset, quote }) => [asset, quote]))].filter(type => !known(type));
  const assets = useQueries({ queries: types.map(assetQuery) }, client);
  const read = new Map(types.map((type, index) => [type, assets[index]?.data]));
  const payouts = rewards.view?.latest ?? [];
  const reached = usePriceAlerts()?.alerts.filter(alert => !waits(alert)) ?? [];
  const { rateOf } = useRates(payouts.map(({ quoteType }) => quoteType));
  const pending = walletPending || (walletFailed && walletRetrying) || rewards.status === "loading" || past.pending;
  const { late, again } = useLate(pending, address);
  const failed = late || walletFailed || rewards.status === "error" || past.failed;
  const state = pending && !late ? "loading" as const : failed ? "failed" as const : "ready" as const;
  return {
    state,
    // Not in parts while they load: one would push the other away from where it stands.
    items: state === "loading" ? [] : [...reached.map(alertItem), ...payouts.map(payout => rewardItem(payout, rateOf)), ...orders.map(order => orderItem(order, type => known(type) ?? read.get(type)))],
    /** Reads again what has no answer yet. A read that hangs is dropped: asking it once more would only wait for it. */
    retry: () => {
      again();
      for (const queryKey of [queryKeys.me.walletIdentity(walletIdentityScope(viewer)), queryKeys.me.rewards.summary(viewer.callsign ?? ""), ["order-history", address]]) {
        void client.resetQueries({ queryKey, predicate: ({ state: read }) => read.data === undefined });
        // A failed read that has its last answer keeps it while it is asked again.
        void client.refetchQueries({ queryKey, predicate: ({ state: read }) => read.status === "error" });
      }
    },
  };
}
