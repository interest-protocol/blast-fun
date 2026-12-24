"use client";

import { queryOptions, useQueries } from "@tanstack/react-query";
import { useState } from "react";

import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";
import { answerInTime } from "#web/lib/answer-in-time.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useTradeKit } from "../../feed-ui/shell-bridge";
import { useQuoteUsdState } from "../../prices/use-quote-usd.ts";
import type { QuickPay } from "../app-home-model";
import { estimateSale, type CurveChain } from "./sell-all-estimate.ts";
import { isDust, type SellAllCoin, type SellAllEstimate, type SellAllSource } from "./sell-all-model.ts";

/** A sale signs the price on screen, so the open list reads it again this often. */
const PRICE_EVERY_MS = 25_000;
/** One slow coin never holds the others: it stays, with "No price". */
const PRICE_WITHIN_MS = 12_000;
/** Where a coin trades changes once, when it leaves its curve, and a closed curve reads it again. */
const PLAN_FOR_MS = 5 * 60_000;
/** A full wallet asks for its prices a few at a time, as a page of quotes does. */
const AT_ONCE = 6;

let asking = 0;
const waiting: (() => void)[] = [];

async function inTurn<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
  if (asking >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else asking += 1;
  try {
    return await ask();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else asking -= 1;
  }
}

const UNREAD: SellAllEstimate = { status: "unread" };

export type SellAllPrices = Readonly<{
  /** What each coin brings now, by coin type; none while it is read. */
  estimates: ReadonlyMap<string, SellAllEstimate>;
  /** The payout coin in dollars. */
  payoutUsd: number | null;
}>;

/**
 * What each coin brings in the payout coin, asked from the browser and only while `live`. Only `refresh` keeps asking:
 * without it a coin is asked for once, and again when a trade changes how much of it is held.
 */
export function useSellAllPrices({ source, payout, curves, live, refresh }: Readonly<{ source: SellAllSource; payout: QuickPay; curves: CurveChain | null; live: boolean; refresh: boolean }>): SellAllPrices {
  const client = useAppQueryClient();
  const kit = useTradeKit();
  const { rate, pending } = useQuoteUsdState(SOCIAL_TRADE_BASE_COINS[payout], { live: true });
  const payoutUsd = rate === null ? null : Number(rate);
  // The button may have asked hours ago: a list never opens on a price that old.
  const [since] = useState(() => refresh ? Date.now() - PRICE_EVERY_MS : 0);
  const { coins, slippageBps } = source;
  const plan = (coin: SellAllCoin, fresh = false) => client.fetchQuery({
    queryKey: queryKeys.me.sellAllPlan(coin.coinType),
    queryFn: () => source.plan(coin.coinType, fresh),
    staleTime: fresh ? 0 : PLAN_FOR_MS,
  });

  const reads = useQueries({
    queries: coins.map((coin) => queryOptions({
      queryKey: queryKeys.me.sellAllPrice(payout, slippageBps, coin.coinType, coin.atoms),
      queryFn: ({ signal }): Promise<SellAllEstimate> => inTurn(() => {
        signal.throwIfAborted();
        if (!kit) return Promise.resolve(UNREAD);
        return answerInTime(() => estimateSale({ payout, slippageBps, payoutUsd, kit, plan, curves }, coin, signal), PRICE_WITHIN_MS, "This price took too long.");
      }),
      // A coin's part of its worth needs the payout coin's rate.
      enabled: live && kit !== null && !pending && !isDust(coin),
      // A coin nothing buys is not asked for again and again.
      refetchInterval: (query) => !refresh || query.state.data?.status === "none" ? false : pollInterval(PRICE_EVERY_MS, query),
      staleTime: PRICE_EVERY_MS,
      retry: false,
    })),
  }, client);

  const estimates = new Map<string, SellAllEstimate>();
  coins.forEach(({ coinType }, index) => {
    const read = reads[index];
    const known = read && read.dataUpdatedAt >= since ? read.data : undefined;
    const estimate = known ?? (read?.isError ? UNREAD : undefined);
    if (estimate) estimates.set(coinType, estimate);
  });
  return { estimates, payoutUsd };
}
