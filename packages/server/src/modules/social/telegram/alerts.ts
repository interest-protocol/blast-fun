import timers from "node:timers/promises";
import { LRUCache } from "lru-cache";

import type { BotReply } from "./bot.ts";
import type { LaunchRef } from "./catalog.ts";
import type { ManualStore } from "./manual-store.ts";
import type { TelegramLink } from "./store.ts";
import type { TrialStore } from "./trial-store.ts";

type Alerts = {
  catalog: { latest(): Promise<readonly LaunchRef[]> };
  store: Pick<ManualStore, "subscribers" | "alerts">;
  access: Pick<TrialStore, "deliveryAccess">;
  send(telegramId: string, text: string, buttons?: BotReply["buttons"]): Promise<void>;
  signal: AbortSignal;
  claimLaunch?(grantId: string, launchId: string): Promise<boolean>;
};

const intervalMs = 15_000;
const freshnessMs = 2 * intervalMs;

function notice(launch: LaunchRef, count: number): BotReply {
  const data = "coin:" + Buffer.from(launch.launchId.slice(2), "hex").toString("base64url");
  const more = count > 1 ? ` and ${count - 1} more` : "";
  return {
    text: `New on Blast · $${launch.symbol}${more}\n/launches · See all\n/alerts · Manage alerts`,
    buttons: [[{ text: `View $${launch.symbol}`, data }]],
  };
}

async function broadcast(
  { store, access, send, signal, claimLaunch }: Alerts,
  page: TelegramLink[],
  message: BotReply,
  expires: number,
  launchId: string,
) {
  const stale = () => signal.aborted || Date.now() >= expires;
  const attempted = new Set<string>();
  let cursor: string | undefined;
  let nextSend = 0;
  async function subscribed(link: TelegramLink) {
    return (await access.deliveryAccess(link)) !== "denied" && (await store.alerts(link));
  }
  async function deliver(link: TelegramLink) {
    if (attempted.has(link.telegramId)) return;
    // Leave headroom for interactive replies under Telegram's free broadcast limit.
    const wait = nextSend - Date.now();
    if (wait > 0) await timers.setTimeout(wait, undefined, { signal });
    if (stale()) return;
    if (!(await subscribed(link)) || stale()) return;
    if (claimLaunch) {
      if (!(await claimLaunch(link.grantId, launchId)) || stale()) return;
      if (!(await subscribed(link)) || stale()) return;
    }
    attempted.add(link.telegramId);
    nextSend = Date.now() + 50;
    await send(link.telegramId, message.text, message.buttons);
  }

  while (!stale()) {
    for (const link of page) {
      if (stale()) return;
      // An unavailable grant, blocked bot or ambiguous delivery affects only this recipient.
      await deliver(link).catch(() => undefined);
    }
    const last = page.at(-1)?.grantId;
    if (stale() || page.length < 100 || !last || (cursor && last <= cursor)) return;
    cursor = last;
    page = await store.subscribers(cursor);
  }
}

/** One pilot process. Remember observations before delivery and never replay a backlog. */
export function startLaunchAlerts(options: Alerts): () => void {
  const stop = new AbortController();
  const signal = AbortSignal.any([options.signal, stop.signal]);
  const { store, catalog } = options;
  // The catalog has 24 entries. Keep a longer history across partial or reordered reads.
  const seen = new LRUCache<string, true>({ max: 256 });
  let previous: number | undefined;

  async function poll() {
    const page = await store.subscribers();
    if (signal.aborted || !page.length) {
      previous = undefined;
      return;
    }
    const entries = await catalog.latest();
    if (signal.aborted) return;
    const now = Date.now();
    const continuous = previous !== undefined && now >= previous && now - previous <= freshnessMs;
    previous = now;
    const fresh: LaunchRef[] = [];
    for (const entry of entries) {
      if (!seen.has(entry.launchId)) fresh.push(entry);
      seen.set(entry.launchId, true);
    }
    if (!continuous || !fresh.length) return;
    await broadcast(
      { ...options, signal },
      page,
      notice(fresh[0], fresh.length),
      now + freshnessMs,
      fresh[0].launchId,
    );
  }

  async function run() {
    while (!signal.aborted) {
      try {
        await poll();
      } catch {
        previous = undefined;
      }
      if (!signal.aborted)
        await timers.setTimeout(intervalMs, undefined, { signal }).catch(() => undefined);
    }
  }

  void run();
  return () => stop.abort();
}
