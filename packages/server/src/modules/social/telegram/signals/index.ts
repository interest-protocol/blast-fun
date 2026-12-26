import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { BotReply, ManualRequest } from "../bot.ts";
import { button, home } from "../chat/cards.ts";
import type { TelegramLink } from "../store.ts";
import type { TrialStore } from "../trial-store.ts";
import { createVenues } from "../venues/index.ts";
import { createDelivery } from "./delivery.ts";
import { createSignalEngine } from "./engine.ts";
import { checkLifecycle, createGuide } from "./guide.ts";
import { detail } from "./guide-cards.ts";
import { supported } from "./guide-input.ts";
import { startListener } from "./listener.ts";
import { createPaper } from "./paper.ts";
import { createStrategies } from "./strategies.ts";
import type { SignalStore } from "./types.ts";

type Tools = Parameters<typeof createVenues>[0] &
  Pick<Parameters<typeof createDelivery>[0], "send"> & {
    store: SignalStore;
    access: Pick<TrialStore, "canUse" | "deliveryAccess">;
  };
const back = [[button("Watchlist", "g:list"), button("New watch", "g:menu")], home];
const unavailable = {
  text: "Draft unavailable. Check /watchlist for duplicates or the 10-plan limit.",
  buttons: back,
};
const waiting =
  "Waiting for live market data. Market alerts and new triggers can be missed while offline.";
function wallets(raw?: string) {
  const addresses = raw?.trim() ? raw.split(",").map((value) => value.trim()) : [];
  if (addresses.some((address) => !SUI_OBJECT_ID_PATTERN.test(address)))
    throw new Error("Invalid tracked wallet list");
  return new Set(addresses);
}

export function createSignals(tools: Tools) {
  const { store, access, env = {} } = tools;
  const smart = wallets(env.BLAST_TELEGRAM_SMART_WALLETS);
  const engine = createSignalEngine({ ...tools, smart });
  const delivery = createDelivery({ ...tools, paper: createPaper(createVenues(tools)) });
  const guide = createGuide(tools);
  const strategies = createStrategies(tools);

  async function approve(link: TelegramLink, id: string): Promise<BotReply> {
    if (!(await access.canUse(link)))
      return { text: "Check /status to activate this plan.", buttons: back };
    const draft = await store.get(link, id);
    if (!draft || draft.state !== "draft" || !supported(draft.scope.venues, draft.condition.kind))
      return unavailable;
    if (draft.condition.kind === "smartBuy" && !smart.size)
      return {
        text: "The tracked-wallet list is unavailable. Choose a different signal.",
        buttons: back,
      };
    const issue = await checkLifecycle(tools.market, draft);
    if (issue) return issue;
    const rule = await store.approve(link, id);
    if (!rule) return unavailable;
    engine.invalidate();
    const card = detail(rule);
    const warning = rule.condition.kind !== "timer" && !engine.healthy() ? "\n\n" + waiting : "";
    return {
      ...card,
      text: "Saved · " + card.text + warning,
      buttons: [[button("Manage", "g:view:" + id)], ...(card.buttons ?? [])],
    };
  }

  async function management(link: TelegramLink, text: string): Promise<BotReply | null> {
    if (/^(?:\/history|what did i miss\??)$/i.test(text)) {
      const results = await store.history(link);
      return {
        text: [
          "Recent activity",
          ...results.map((r) => r.slice(0, 350)),
          !results.length && "No activity yet.",
          !engine.healthy() && waiting,
        ]
          .filter(Boolean)
          .join("\n\n"),
        buttons: back,
      };
    }
    if (/^(?:\/stopbuys|stop buying(?: but keep exits)?)$/i.test(text)) {
      const count = await store.pauseBuys(link);
      engine.invalidate();
      return {
        text: "Paused " + count + " paper buy plans. Sell plans and alerts are unchanged.",
        buttons: back,
      };
    }
    return null;
  }

  async function handle(request: ManualRequest): Promise<BotReply | null> {
    const { link, sender, text, callback } = request;
    if (!link || link.telegramId !== sender) return null;
    const decision = callback && /^s:(approve|cancel):([a-f0-9-]{36})$/.exec(text);
    if (decision) {
      if (decision[1] === "approve") return approve(link, decision[2]);
      return (await store.cancelDraft(link, decision[2]))
        ? { text: "Draft cancelled.", buttons: back }
        : unavailable;
    }
    if (!callback) {
      const response = await management(link, text);
      if (response) return response;
    }
    return guided(request);
  }

  async function guided(request: ManualRequest) {
    const { callback, text } = request;
    const reply = await guide(request);
    if (reply) {
      if (callback && /^g:(pause|resume|stop):/.test(text)) engine.invalidate();
      if (!engine.healthy() && /^(?:Watchlist\n|active\n)/.test(reply.text))
        return { ...reply, text: reply.text + "\n\n" + waiting };
      return reply;
    }
    return strategies(request);
  }

  async function start(signal: AbortSignal, baseUrl: string) {
    const close = await startListener(env, baseUrl, engine.accept);
    const stop = delivery.start(signal);
    return async () => {
      await Promise.all([close(), stop()]);
    };
  }
  return { handle, start, accept: engine.accept, drain: delivery.drain };
}
