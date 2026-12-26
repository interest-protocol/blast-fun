"use client";

import { queryOptions, useQueries, type QueryState } from "@tanstack/react-query";
import { useState } from "react";

import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";
import { answerInTime } from "#web/lib/answer-in-time.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval, type AnsweredQuery } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { saleQuoteConcurrency } from "#web/lib/site.ts";

import { useTradeKit } from "../../feed-ui/shell-bridge";
import { useQuoteUsdState } from "../../prices/use-quote-usd.ts";
import type { QuickPay } from "../app-home-model";
import { estimateSale, type CurveChain } from "./sell-all-estimate.ts";
import type { SellPlan } from "./portfolio-model.ts";
import { isDust, quoteDrifted, type SellAllCoin, type SellAllEstimate, type SellAllSource } from "./sell-all-model.ts";

/** A sale signs the price on screen, so the open list reads it again this often. */
const PRICE_EVERY_MS = 25_000;
/** A price the dollars have moved under holds the sale back, so it is read again at once; after a failure, at the usual pace, and half as often after each one more. */
const DRIFTED_AGAIN_MS = 1_000;
/** One slow coin never holds the others: it stays, with "No price". */
const PRICE_WITHIN_MS = 12_000;
/** Where a coin trades changes once, when it leaves its curve, and a closed curve reads it again. */
const PLAN_FOR_MS = 5 * 60_000;
const AT_ONCE = saleQuoteConcurrency();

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
type Known = Readonly<{ initialData?: SellAllEstimate; initialDataUpdatedAt?: number }>;
const knownFrom = (state: QueryState<SellAllEstimate> | undefined): Known => state?.data ? { initialData: state.data, initialDataUpdatedAt: state.dataUpdatedAt } : {};
/** A price judged before the coin's value or the payout coin's rate went away: what it pays stands, and what it loses is unknown. */
function unjudged(state: QueryState<SellAllEstimate> | undefined): Known {
  const known = knownFrom(state);
  return known.initialData?.status === "priced" ? { ...known, initialData: { ...known.initialData, share: null, impactBps: known.initialData.routeBps ?? null } } : known;
}
/** The browser has no route for it, and our server may. */
const forServer = (estimate: SellAllEstimate | undefined) => estimate?.status === "unread" && estimate.serverMay === true;

export type SellAllPrices = Readonly<{
  /** What each coin brings now, by coin type; none while it is read. */
  estimates: ReadonlyMap<string, SellAllEstimate>;
  /** The payout coin in dollars. */
  payoutUsd: number | null;
  /** That rate is an old one, so no price judged by it can be sold at. */
  late: boolean;
  /** Asks again for these coins where no newer price comes by itself: a sale kept them, so the price was old. */
  askAgain: (coinTypes: readonly string[]) => void;
}>;

/**
 * What each coin brings in the payout coin, asked from the browser and only while `live`. The button asks nothing of our
 * server, nothing for a coin whose value is unknown, and once per other coin, and again when a trade changes how much of it is held: every trader who opens the
 * portfolio has it. The list keeps asking. A coin the browser has no route for is asked of our server there, once each
 * time the list opens: that price stands until a sale refuses it, or the dollars move under it. So does the price of dust, which only the list asks
 * for: a wallet can hold hundreds of such coins.
 */
export function useSellAllPrices({ source, payout, curves, live, shownOn }: Readonly<{ source: SellAllSource; payout: QuickPay; curves: CurveChain | null; live: boolean; shownOn: "button" | "list" }>): SellAllPrices {
  const client = useAppQueryClient();
  const kit = useTradeKit();
  const { rate, pending, late } = useQuoteUsdState(SOCIAL_TRADE_BASE_COINS[payout], { live: true });
  const payoutUsd = rate === null ? null : Number(rate);
  // A price asked for without a rate, or for a coin without a value, was never held against the coin's worth, so it does not stand once both are known. Dust sells at any loss.
  const rated = (coin: SellAllCoin): boolean | "dust" => isDust(coin) ? "dust" : payoutUsd !== null && coin.usd !== null;
  const list = shownOn === "list";
  const [opening] = useState(() => Date.now());
  // The button may have asked hours ago: a list never opens on a price that old.
  const since = list ? opening - PRICE_EVERY_MS : 0;
  const { coins, slippageBps } = source;
  const readPlan = (coin: SellAllCoin, fresh = false) => client.fetchQuery({
    queryKey: queryKeys.me.sellAllPlan(coin.coinType),
    queryFn: () => source.plan(coin.coinType, fresh),
    staleTime: fresh ? 0 : PLAN_FOR_MS,
  });
  /** Asks nothing. A coin the page knows nothing of is looked for in the pools, and one that left its curve just now is left out. */
  const knownPlan = async ({ coinType }: SellAllCoin, fresh = false): Promise<SellPlan> => fresh ? { route: "none", why: "" } : source.known(coinType) ?? { route: "swap" };
  const ask = (asks: "browser" | "server", coin: SellAllCoin, signal: AbortSignal) => inTurn(() => {
    signal.throwIfAborted();
    if (!kit) return Promise.resolve(UNREAD);
    const pricing = { payout, slippageBps, payoutUsd, kit, asks, plan: list ? readPlan : knownPlan, curves };
    // One that took too long is dropped too, or the next ones would pile up on it.
    // `AbortSignal.any` is newer than the oldest browsers we support.
    const over = new AbortController();
    const end = () => over.abort();
    signal.addEventListener("abort", end, { once: true });
    return answerInTime(() => estimateSale(pricing, coin, over.signal), PRICE_WITHIN_MS, "This price took too long.").finally(() => {
      signal.removeEventListener("abort", end);
      end();
    });
  });
  // A coin's part of its worth needs the payout coin's rate, and a current one: it decides which sales lose too much.
  const wanted = (coin: SellAllCoin) => live && kit !== null && !pending && !late && (list || rated(coin) === true);

  const drifted = (coin: SellAllCoin, estimate: SellAllEstimate | undefined) => list && live && quoteDrifted(coin, estimate, payout, payoutUsd);
  const again = (query: AnsweredQuery & Readonly<{ state: Pick<QueryState, "status"> }>) => query.state.status === "error" ? pollInterval(PRICE_EVERY_MS * 2 ** Math.min(query.state.errorUpdateCount - 1, 4), query) : DRIFTED_AGAIN_MS;

  const reads = useQueries({
    queries: coins.map((coin) => {
      const keyOn = (where: "button" | "list", judged = rated(coin)) => queryKeys.me.sellAllPrice(where, payout, judged, slippageBps, coin.coinType, coin.atoms);
      const button = list && source.known(coin.coinType) ? client.getQueryState<SellAllEstimate>(keyOn("button")) : undefined;
      // The list opens with the button's prices already in.
      const opens = button?.data?.status === "priced" ? knownFrom(button) : {};
      const known = list && rated(coin) === false ? unjudged(client.getQueryState<SellAllEstimate>(keyOn("list", true))) : opens;
      return queryOptions({
        queryKey: keyOn(shownOn),
        queryFn: ({ signal }): Promise<SellAllEstimate> => ask("browser", coin, signal),
        enabled: wanted(coin),
        ...known,
        // Dust, a coin nothing buys, or one left to our server, is not asked for again and again.
        refetchInterval: (query) => drifted(coin, query.state.data) ? again(query) : !list || isDust(coin) || query.state.data?.status === "none" || forServer(query.state.data) ? false : pollInterval(PRICE_EVERY_MS, query),
        // Dust asked for since this list opened is not asked for again when a sale ends either.
        staleTime: ({ state }) => list && isDust(coin) && state.dataUpdatedAt >= since ? Infinity : PRICE_EVERY_MS,
        retry: false,
      });
    }),
  }, client);
  const browserPrice = (index: number) => {
    const read = reads[index];
    const known = read && read.dataUpdatedAt >= since ? read.data : undefined;
    return known ?? (read?.isError ? UNREAD : undefined);
  };
  const leftToServer = (index: number) => list && forServer(browserPrice(index));

  const answers = useQueries({
    queries: coins.map((coin, index) => {
      const key = (judged = rated(coin)) => queryKeys.me.sellAllServerPrice(opening, coin.coinType, payout, judged, slippageBps, coin.atoms);
      return queryOptions({
        queryKey: key(),
        queryFn: async ({ signal }): Promise<SellAllEstimate> => {
          const answer = await ask("server", coin, signal);
          // Our server was busy: a coin it priced before is asked for again, not left without a price.
          if (answer.status === "unread" && client.getQueryData<SellAllEstimate>(key())?.status === "priced") throw new Error("This price could not be read.");
          return answer;
        },
        enabled: wanted(coin) && leftToServer(index),
        ...(rated(coin) === false ? unjudged(client.getQueryState<SellAllEstimate>(key(true))) : {}),
        staleTime: Infinity,
        // Asked once, and once more each time the dollars move under it.
        refetchInterval: (query) => drifted(coin, query.state.data) ? again(query) : false,
        retry: false,
      });
    }),
  }, client);

  const estimates = new Map<string, SellAllEstimate>();
  coins.forEach((coin, index) => {
    const answer = answers[index];
    const read = leftToServer(index) ? answer : reads[index];
    const estimate = leftToServer(index) ? answer?.data ?? (answer?.isError ? UNREAD : undefined) : browserPrice(index);
    // None while it is read again: the coin keeps its tick, and the sale waits. Once that fails, the others do not wait for it.
    if (!drifted(coin, estimate)) { if (estimate) estimates.set(coin.coinType, estimate); }
    else if (read?.isError) estimates.set(coin.coinType, UNREAD);
  });
  const askAgain = (coinTypes: readonly string[]) => {
    const kept = new Set(coinTypes);
    for (const coinType of kept) {
      const queryKey = queryKeys.me.sellAllServerPrices(opening, coinType);
      // One not in use can have begun from the refused price, and a reset would bring that back.
      client.removeQueries({ queryKey, type: "inactive" });
      void client.resetQueries({ queryKey });
    }
    // No other price of dust comes by itself.
    for (const coin of coins) if (kept.has(coin.coinType) && isDust(coin)) void client.resetQueries({ queryKey: queryKeys.me.sellAllPrice("list", payout, rated(coin), slippageBps, coin.coinType, coin.atoms) });
  };
  return { estimates, payoutUsd, late, askAgain };
}
