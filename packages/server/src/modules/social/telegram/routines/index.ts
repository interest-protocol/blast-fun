import type { Pool } from "pg";

import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import type { BotReply, ManualRequest } from "../bot.ts";
import type { createLaunchCatalog } from "../catalog.ts";
import type { Market } from "../market.ts";
import type { TelegramLink } from "../store.ts";
import {
  approved,
  details,
  draftCard,
  expired,
  help,
  menu,
  notice,
  plans,
  watchlist,
} from "./cards.ts";
import { parseRoutine, type Request } from "./parse.ts";
import { createRoutineStore } from "./storage.ts";
import type { RoutineInput, RoutineStore } from "./types.ts";
import { type Delivery, live, startWake } from "./wake.ts";

export type RoutineDependencies = Delivery & {
  catalog: Pick<ReturnType<typeof createLaunchCatalog>, "find">;
};
type Proposal = Extract<Request, { kind: "dca" | "price" }>;
const inactive = {
  text: "Check /status to activate alerts and reminders. You can still stop existing plans.",
  buttons: [menu],
};

async function resolve(tools: RoutineDependencies, query: string): Promise<Market | null> {
  if (isSuiAddress(query)) return tools.market.read(query);
  const matches = await tools.catalog.find(query);
  if (matches.length !== 1) return null;
  const market = await tools.market.read(matches[0].launchId);
  return market.coinType === matches[0].coinType && live(matches[0], market) ? market : null;
}

function proposal(request: Proposal, market: Market): RoutineInput {
  const coin = { symbol: market.symbol, launchId: market.launchId };
  return request.kind === "dca"
    ? {
        ...coin,
        kind: request.kind,
        amount: request.amount,
        intervalMinutes: request.intervalMinutes,
      }
    : { ...coin, kind: request.kind, direction: request.direction, price: request.price };
}

export function routineHandler(store: RoutineStore, tools: RoutineDependencies) {
  async function remove(link: TelegramLink, query: string): Promise<BotReply> {
    const matches = (await store.watchlist(link)).filter(
      (coin) => coin.launchId === query || coin.symbol.toLowerCase() === query.toLowerCase(),
    );
    if (matches.length !== 1)
      return { text: "Select the exact coin to remove in /watchlist.", buttons: [menu] };
    const removed = await store.unwatch(link, matches[0].launchId);
    return {
      text: removed
        ? "Removed from watchlist. Existing alerts are unchanged."
        : "This coin is no longer saved.",
      buttons: [menu],
    };
  }

  async function preview(link: TelegramLink, id: string): Promise<BotReply> {
    const plan = (await store.list(link)).find((item) => item.id === id);
    if (plan?.kind !== "dca") return expired;
    const market = await tools.market.read(plan.launchId);
    if (!live(plan, market) || !(await store.current(link, id))) return expired;
    return notice(plan, details(market, tools.market.quote(market, "buy", plan.amount)));
  }

  async function create(
    link: TelegramLink,
    request: Proposal | Extract<Request, { kind: "watch" }>,
  ): Promise<BotReply> {
    const market = await resolve(tools, request.query);
    if (!market || market.lifecycle !== "Live")
      return {
        text: "I couldn’t identify one live Blast coin. Try the full coin type or launch ID.",
        buttons: [menu],
      };
    if (request.kind === "watch") {
      const added = await store.watch(link, { launchId: market.launchId, symbol: market.symbol });
      return {
        text: added ? "Watching " + details(market) : "Already saved or your watchlist is full.",
        buttons: [menu],
      };
    }
    const input = proposal(request, market);
    const quote =
      input.kind === "dca" ? tools.market.quote(market, "buy", input.amount) : undefined;
    const description = details(market, quote);
    const draft = await store.draft(link, input);
    return draft
      ? draftCard(draft, description)
      : { text: "Couldn’t save this draft. Check your plans or try later.", buttons: [menu] };
  }

  async function respond(link: TelegramLink, request: Request): Promise<BotReply> {
    switch (request.kind) {
      case "help":
        return { text: help, buttons: [menu] };
      case "cancel":
        return (await store.cancel(link, request.id))
          ? { text: "Plan stopped.", buttons: [menu] }
          : expired;
      case "unwatch":
        return remove(link, request.query);
      case "watchlist":
        return watchlist(await store.watchlist(link), request.page);
      case "list":
        return plans(await store.list(link));
    }
    if (!(await tools.access.canUse(link))) return inactive;
    switch (request.kind) {
      case "approve": {
        const plan = await store.approve(link, request.id);
        return plan ? approved(plan) : expired;
      }
      case "preview":
        return preview(link, request.id);
      default:
        return create(link, request);
    }
  }

  return async ({ text, callback, sender, link }: ManualRequest): Promise<BotReply | null> => {
    if (!link || link.telegramId !== sender) return null;
    const request = parseRoutine(text, callback);
    if (!request) return null;
    try {
      return await respond(link, request);
    } catch {
      return {
        text: "Couldn’t verify this request. Check /routines or /watchlist before trying again.",
        buttons: [menu],
      };
    }
  };
}

export function createRoutines(pool: Pool, botId: string, dependencies: RoutineDependencies) {
  const store = createRoutineStore(pool, botId);
  return {
    handle: routineHandler(store, dependencies),
    start: (signal: AbortSignal) => startWake(store, dependencies, signal),
  };
}
