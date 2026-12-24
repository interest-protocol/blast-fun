import { setTimeout as sleep } from "node:timers/promises";
import type { BotReply } from "../bot.ts";
import type { createBlastMarket, Market } from "../market.ts";
import type { TrialStore } from "../trial-store.ts";
import { details, notice, triggered } from "./cards.ts";
import type { Coin, RoutineClaim, RoutineStore } from "./types.ts";

export type Delivery = {
  access: Pick<TrialStore, "canUse" | "deliveryAccess">;
  market: ReturnType<typeof createBlastMarket>;
  send(sender: string, text: string, buttons?: BotReply["buttons"]): Promise<void>;
};

export function live(coin: Coin, market: Market) {
  return (
    coin.launchId === market.launchId &&
    coin.symbol === market.symbol &&
    market.lifecycle === "Live" &&
    Math.abs(Date.now() - Date.parse(market.asOf)) <= 15_000
  );
}

async function deliver(
  store: RoutineStore,
  tools: Delivery,
  item: RoutineClaim,
  signal: AbortSignal,
) {
  const { link, routine } = item;
  // This reminder makes no model request. A pending hold for a chat turn
  // must not discard an already claimed reminder.
  if ((await tools.access.deliveryAccess(link)) === "denied" || signal.aborted) return;
  const market = await tools.market.read(routine.launchId);
  if (!live(routine, market)) return;
  if (routine.kind === "price" && !triggered(market, routine)) return;
  const quote =
    routine.kind === "dca" ? tools.market.quote(market, "buy", routine.amount) : undefined;
  const reply = notice(routine, details(market, quote));
  if (signal.aborted || !(await store.current(link, routine.id))) return;
  if (
    (await tools.access.deliveryAccess(link)) === "denied" ||
    !live(routine, market) ||
    signal.aborted
  )
    return;
  // Consume a one-shot alert exactly once before I/O, even if delivery is ambiguous.
  if (routine.kind === "price" && !(await store.cancel(link, routine.id))) return;
  if (signal.aborted) return;
  await tools.send(link.telegramId, reply.text, reply.buttons);
}

export async function wake(store: RoutineStore, tools: Delivery, signal: AbortSignal) {
  if (signal.aborted) return;
  const batch = await store.claim(10);
  // One bounded batch in flight. A stale market or a blocked chat cannot starve the next recipient.
  for (const item of batch) {
    if (signal.aborted) return;
    await deliver(store, tools, item, signal).catch(() => undefined);
  }
}

export function startWake(store: RoutineStore, tools: Delivery, signal: AbortSignal) {
  const stop = new AbortController();
  const active = AbortSignal.any([signal, stop.signal]);
  async function run() {
    while (!active.aborted) {
      await wake(store, tools, active).catch(() => undefined);
      if (!active.aborted) await sleep(5_000, undefined, { signal: active }).catch(() => undefined);
    }
  }
  void run();
  return () => stop.abort();
}
