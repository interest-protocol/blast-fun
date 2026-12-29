import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";

import type { OrderEngine } from "./engine.ts";
import { dueOrders, stopsWithoutAccount } from "./store.ts";

/** An open app asks about its order every second or two, so one left alone this long is ours to finish. */
const IDLE_MS = 10_000;
const BATCH = 20;
const PARALLEL = 4;

/**
 * Finishes the orders of closed apps: an approved transaction gets its result, and a step nobody signed ends. Several
 * processes may run it at once, because an order lets one look at a time.
 */
export async function finishIdleOrders(engine: Pick<OrderEngine, "advance" | "findAccount">, db: ReadableDatabase): Promise<void> {
  const due = await dueOrders(db, IDLE_MS, BATCH);
  const next = due.values();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (const orderId of next) await engine.advance(orderId).catch(() => observeMetric("social.app_order", { outcome: "sweep_failed" }));
  }));
  for (const orderId of await stopsWithoutAccount(db, PARALLEL)) {
    await engine.findAccount(orderId).catch(() => observeMetric("social.app_order", { outcome: "account_look_failed" }));
  }
  const { rows: [late] } = await db.read<{ orders: number }>("SELECT count(*)::int AS orders FROM social_app_orders WHERE open AND created_at < now() - interval '3 days'");
  // Money that is still on its way after three days needs a person at Blast.
  if (late!.orders > 0) console.error(JSON.stringify({ error: "social.app_orders_late", orders: late!.orders }));
}
