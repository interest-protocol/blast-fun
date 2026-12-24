import { setTimeout as delay } from "node:timers/promises";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { concurrencyFromEnvironment } from "@blast/server/lib/concurrency.ts";
import { reconcileExecution } from "../execution-receipt.ts";
import type { createBlastMarket } from "../market.ts";
import type { OrderStore } from "./storage.ts";
import type { createReceipts } from "./receipts.ts";

type Store = Pick<OrderStore, "pending" | "settle">;
type Market = Pick<ReturnType<typeof createBlastMarket>, "read">;

// Each pass visits at most one page. Advance past missing evidence and retry
// after wrapping so a permanently unknown digest cannot starve the next wallet.
export function settlementPass(
  store: Store,
  market: Market,
  client: SuiGrpcClient,
  limit: number,
  notify = false,
) {
  let after: string | undefined;
  return async () => {
    const orders = await store.pending(after, limit);
    after = orders.length === limit ? orders.at(-1)?.id : undefined;
    if (!orders.length) return;
    const launches = new Map<string, ReturnType<Market["read"]>>();
    const results = await Promise.allSettled(
      orders.map(async (order) => {
        const key = order.launchId;
        const read = launches.get(key) ?? market.read(key);
        launches.set(key, read);
        const launch = await read;
        if (launch.launchId !== key || launch.coinType !== order.coinType) return "pending";
        const outcome = await reconcileExecution(client, order, launch.decimals);
        if (outcome.status === "submitted") return "pending";
        return (await store.settle(order, outcome, notify)) ? outcome.status : "unchanged";
      }),
    );
    const counts = {
      confirmed: 0,
      failed: 0,
      pending: 0,
      unchanged: 0,
      errors: 0,
    };
    for (const result of results) {
      if (result.status === "rejected") counts.errors++;
      else counts[result.value]++;
    }
    observeMetric("telegram.trade.settlement", counts);
  };
}

export function startSettlement(
  env: Readonly<Record<string, string | undefined>>,
  baseUrl: string,
  store: Store,
  market: Market,
  signal: AbortSignal,
  receipts?: Pick<ReturnType<typeof createReceipts>, "drain">,
) {
  if (env.BLAST_TELEGRAM_SETTLEMENT !== "true") return;
  const limit = concurrencyFromEnvironment(env, "BLAST_TELEGRAM_SETTLEMENT_CONCURRENCY", 4, 8);
  const client = new SuiGrpcClient({
    network: "mainnet",
    baseUrl,
    format: "text",
    fetch: boundedFetch(5_000),
  });
  const pass = settlementPass(store, market, client, limit, !!receipts);
  const stop = new AbortController();
  const shutdown = AbortSignal.any([signal, stop.signal]);
  async function poll() {
    while (!shutdown.aborted) {
      await pass().catch(() => console.error("telegram_settlement_read_failed"));
      // Run even when no new order settled. A previous process may have
      // stopped after committing the fill but before its notification.
      if (receipts && !shutdown.aborted)
        await receipts
          .drain(limit, shutdown)
          .catch(() => console.error("telegram_receipt_claim_failed"));
      if (shutdown.aborted) break;
      await delay(5_000, undefined, { signal: shutdown }).catch(() => undefined);
    }
  }
  const running = poll();
  return () => {
    stop.abort();
    return running;
  };
}
