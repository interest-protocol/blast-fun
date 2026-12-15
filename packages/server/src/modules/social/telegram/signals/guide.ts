import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import type { BotReply, ManualRequest } from "../bot.ts";
import type { createLaunchCatalog, LaunchRef } from "../catalog.ts";
import { button } from "../chat/cards.ts";
import type { Market } from "../market.ts";
import type { TelegramLink } from "../store.ts";
import type { TrialStore } from "../trial-store.ts";
import {
  choosePads,
  chooseSignal,
  detail,
  disambiguate,
  guideExamples,
  guideHome,
  watchlist,
} from "./guide-cards.ts";
import { canStillTrigger, parseGuide, type GuideAction } from "./guide-input.ts";
import { review } from "./review.ts";
import type { Scope, SignalStore, Rule } from "./types.ts";

type Tools = {
  store: SignalStore;
  access: Pick<TrialStore, "canUse">;
  catalog: Pick<ReturnType<typeof createLaunchCatalog>, "find">;
  market: { read(launchId: string): Promise<LaunchRef & Pick<Market, "lifecycle">> };
};
type Select = Extract<GuideAction, { kind: "select" }>;
type Control = Extract<GuideAction, { id: string }>;
const back = [[button("Watchlist", "g:list"), button("Add a watch", "g:menu")]];
const unavailable = { text: "This watch has changed. Check your watchlist.", buttons: back };
const inactive = {
  text: "Check /status to start or resume watches. You can still pause or stop them.",
  buttons: back,
};

async function resolve(
  tools: Tools,
  target: Select["target"],
): Promise<{ scope: Scope; coinType?: string; lifecycle?: Market["lifecycle"] } | BotReply> {
  if ("venues" in target) return { scope: { venues: target.venues } };
  const id = parseLaunchId(target.query);
  const matches = id
    ? []
    : (await tools.catalog.find(target.query)).filter((coin) =>
        COIN_TYPE.test(target.query)
          ? coin.coinType === target.query
          : coin.symbol.toLowerCase() === target.query.toLowerCase(),
      );
  if (!id && matches.length !== 1) return disambiguate(matches);
  const launchId = id ?? matches[0].launchId;
  const coin = await tools.market.read(launchId);
  if (
    coin.launchId !== launchId ||
    !coin.coinType.endsWith("::" + coin.symbol) ||
    (!id && (coin.coinType !== matches[0].coinType || coin.symbol !== matches[0].symbol)) ||
    coin.lifecycle === "Migrated"
  ) {
    return {
      text: "I couldn’t verify a current Blast curve. Check the full coin type or launch ID.",
      buttons: back,
    };
  }
  return {
    scope: { venues: ["blast"], launchId, symbol: coin.symbol },
    coinType: coin.coinType,
    lifecycle: coin.lifecycle,
  };
}

// An exact coin can open or finish bonding while the user is reviewing a
// draft or while a watch is paused. Verify again before enabling it.
export async function checkLifecycle(
  market: Tools["market"],
  { scope, condition }: Rule,
): Promise<BotReply | null> {
  if (!scope.launchId) return null;
  const coin = await market.read(scope.launchId).catch(() => null);
  if (!coin || coin.launchId !== scope.launchId || coin.symbol !== scope.symbol) {
    return { text: "I couldn’t verify the current Blast curve. Try again.", buttons: back };
  }
  return canStillTrigger(condition.kind, coin.lifecycle)
    ? null
    : {
        text: "This event can no longer happen on this curve. Choose another watch.",
        buttons: back,
      };
}

export function createGuide(tools: Tools) {
  const { store, access } = tools;

  async function select(link: TelegramLink, { target, condition }: Select): Promise<BotReply> {
    if (!(await access.canUse(link))) return inactive;
    const result = await resolve(tools, target);
    if ("text" in result) return result;
    const { scope, coinType, lifecycle } = result;
    if (!condition || !canStillTrigger(condition.kind, lifecycle)) {
      const picker = chooseSignal(scope, coinType, lifecycle);
      if (condition?.kind === "open" && lifecycle === "Live")
        return { ...picker, text: "Trading has already opened.\n\n" + picker.text };
      return picker;
    }
    return review(link, store, { scope, condition, action: { kind: "notify" } });
  }

  async function control(link: TelegramLink, action: Control): Promise<BotReply> {
    const { id, kind } = action;
    const rule = await store.get(link, id);
    if (!rule || (rule.state !== "active" && rule.state !== "paused")) return unavailable;
    if (kind === "view") return detail(rule);
    if (kind === "more") {
      const { launchId, venues } = rule.scope;
      return select(link, { kind: "select", target: launchId ? { query: launchId } : { venues } });
    }
    if (kind === "resume") {
      if (!(await access.canUse(link))) return inactive;
      const issue = await checkLifecycle(tools.market, rule);
      if (issue) return issue;
    }
    const next = ({ pause: "paused", resume: "active", stop: "cancelled" } as const)[kind];
    if (rule.state === next || !(await store.set(link, id, next))) return unavailable;
    if (next === "cancelled")
      return { text: "Watch stopped. Your other plans are unchanged.", buttons: back };
    return detail({ ...rule, state: next });
  }

  async function respond(link: TelegramLink, action: GuideAction): Promise<BotReply> {
    if ("id" in action) return control(link, action);
    switch (action.kind) {
      case "list":
        return watchlist(await store.list(link));
      case "unsupported":
        return {
          text: "This signal needs data unavailable for one or more selected pads. Choose Blast for all signals, or change pads.",
          buttons: [[button("Watch Blast", "g:select:b"), button("Change pads", "g:launch")]],
        };
      case "examples":
        return guideExamples;
      case "menu":
        return guideHome;
      case "pads":
        return choosePads(action.venues);
      case "select":
        return select(link, action);
    }
  }

  return async function guide({
    text,
    callback,
    sender,
    link,
  }: ManualRequest): Promise<BotReply | null> {
    if (!link || link.telegramId !== sender) return null;
    const action = parseGuide(text, callback);
    if (!action) return null;
    try {
      return await respond(link, action);
    } catch {
      return {
        text: "I couldn’t verify this watch. Check /watchlist before trying again.",
        buttons: back,
      };
    }
  };
}
