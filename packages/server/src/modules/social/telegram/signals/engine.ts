import { LRUCache } from "lru-cache";
import type { TrialStore } from "../trial-store.ts";
import { matchEvent, type Fanout } from "./fanout.ts";
import { createMatcher } from "./matcher.ts";
import { eventSchema, freshMarketTime } from "./schema.ts";
import type { MarketBatch } from "./source.ts";
import type { MarketEvent, SignalStore, Subscription } from "./types.ts";

type Tools = {
  store: Pick<SignalStore, "enqueue" | "subscriptions">;
  access: Pick<TrialStore, "deliveryAccess">;
  smart: ReadonlySet<string>;
};

const identity = (event: MarketEvent) => event.venue + ":" + event.launchId;

// Wait for all started writes before accepting another checkpoint, including on failure.
async function bounded<T>(items: T[], work: (item: T) => Promise<void>) {
  let index = 0;
  const workers = Array.from({ length: Math.min(8, items.length) }, async () => {
    while (index < items.length) await work(items[index++]);
  });
  const failed = (await Promise.allSettled(workers)).find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}

export function createSignalEngine({ store, access, smart }: Tools) {
  const matcher = createMatcher();
  const seen = new LRUCache<string, true>({ max: 50000 });
  const cache = new LRUCache<string, Promise<Subscription[]>>({ max: 2048, ttl: 2000 });
  let last: number | undefined;
  let lastAt = 0;
  let healthyAt = 0;
  let busy = false;
  function subscriptions(event: MarketEvent) {
    const key = identity(event);
    const known = cache.get(key);
    if (known) return known;
    const pending = store.subscriptions(event.venue, event.launchId);
    cache.set(key, pending);
    return pending;
  }

  type Frame = {
    checkpoint: number;
    at: number;
    healthy: boolean;
    ids: Set<string>;
    byGrant: Fanout;
  };
  let retry: Frame | undefined;
  function normalize({ events: rawEvents, at, checkpoint, complete }: MarketBatch) {
    const events: MarketEvent[] = [];
    const ids = new Set<string>();

    for (const raw of rawEvents) {
      const result = eventSchema.safeParse(raw);
      if (!result.success || raw.at !== at || raw.checkpoint !== checkpoint) {
        complete = false;
        continue;
      }
      if (seen.has(raw.id) || ids.has(raw.id)) continue;
      ids.add(raw.id);
      const event = result.data;
      events.push({ ...event, smart: !!event.wallet && smart.has(event.wallet) });
    }
    return { events, ids, complete };
  }
  async function prepare(batch: MarketBatch): Promise<Frame> {
    const { at, checkpoint } = batch;
    const gap = batch.gap || last === undefined || checkpoint !== last + 1;
    const { events, ids, complete } = normalize(batch);

    const byMarket = new Map<string, Subscription[]>();
    const markets = new Map(events.map((e) => [identity(e), e]));
    await bounded([...markets.values()], async (event) => {
      byMarket.set(identity(event), await subscriptions(event));
    });
    if (gap || !complete) matcher.reset(at);
    const byGrant: Fanout = new Map();
    for (const event of events) {
      matchEvent(
        byGrant,
        event,
        byMarket.get(identity(event)) ?? [],
        matcher.observe(event),
        complete,
        gap,
      );
    }
    if (!complete) matcher.reset(at);
    return { checkpoint, at, healthy: complete && !gap, ids, byGrant };
  }

  async function commit(frame: Frame) {
    await bounded([...frame.byGrant.values()], async ({ orders, alerts }) => {
      const hits = [...orders.values(), ...alerts];
      if ((await access.deliveryAccess(hits[0].subscription.link)) === "denied") return;
      for (const { event, subscription, key, reason } of hits) {
        if (subscription.rule.action.kind !== "notify" && !freshMarketTime(event.at)) continue;
        await store.enqueue(subscription, event, key, reason);
      }
    });
    for (const id of frame.ids) seen.set(id, true);
    last = frame.checkpoint;
    lastAt = frame.at;
    healthyAt = frame.healthy ? frame.at : 0;
  }

  async function accept(batch: MarketBatch) {
    if (busy) throw new Error("Unordered market feed");
    if (last !== undefined && (batch.checkpoint <= last || batch.at < lastAt)) return;
    busy = true;
    try {
      // Preserve the evaluated crossings on an ambiguous database failure.
      // Unique job keys make replay of the same writes safe.
      if (retry) {
        if (batch.checkpoint < retry.checkpoint || batch.at < retry.at)
          throw new Error("Unordered market retry");
        if (!freshMarketTime(retry.at)) {
          // Partial writes have unique job keys, but the remaining crossings
          // are stale. The next frame must start a new observation window.
          if (batch.checkpoint === retry.checkpoint) throw new Error("Expired market retry");
          retry = undefined;
          batch = { ...batch, gap: true };
        } else if (retry.checkpoint !== batch.checkpoint) {
          await commit(retry);
          retry = undefined;
        }
      }
      retry ??= await prepare(batch);
      await commit(retry);
      retry = undefined;
    } catch (error) {
      cache.clear();
      healthyAt = 0;

      throw error;
    } finally {
      busy = false;
    }
  }
  return {
    accept,
    invalidate: () => cache.clear(),
    healthy: () => healthyAt > 0 && freshMarketTime(healthyAt),
  };
}
