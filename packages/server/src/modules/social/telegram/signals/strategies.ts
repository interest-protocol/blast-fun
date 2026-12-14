import { autoTrigger } from "./schema.ts";
import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { BotReply, ManualRequest } from "../bot.ts";
import type { createLaunchCatalog } from "../catalog.ts";
import { button, home } from "../chat/cards.ts";
import type { createBlastMarket } from "../market.ts";
import type { TelegramLink } from "../store.ts";
import type { TrialStore } from "../trial-store.ts";
import { review } from "./review.ts";
import { parseStrategy } from "./strategies-parse.ts";
import type { SignalStore } from "./types.ts";

type Tools = {
  store: SignalStore;
  access: Pick<TrialStore, "canUse">;
  catalog: Pick<ReturnType<typeof createLaunchCatalog>, "find">;
  market: Pick<ReturnType<typeof createBlastMarket>, "read">;
};

const inactive = { text: "Check /status to activate paper strategies.", buttons: [home] };
const missing = { text: "Choose an active Blast watch in /watchlist.", buttons: [home] };

export function createStrategies(tools: Tools) {
  return async function handle({
    link,
    text,
    callback,
    sender,
  }: ManualRequest): Promise<BotReply | null> {
    if (!link || link.telegramId !== sender) {
      return null;
    }
    const auto = callback && text.startsWith("s:auto:");
    const order = callback ? null : parseStrategy(text);
    if (!auto && !order) {
      return null;
    }
    if (order && "help" in order) {
      return { text: order.help, buttons: [home] };
    }

    try {
      if (!(await tools.access.canUse(link))) {
        return inactive;
      }
      if (!order) {
        return await autoBuy(tools.store, link, text);
      }
      const market = await resolve(tools, order.query);
      if (
        !market ||
        market.lifecycle !== "Live" ||
        !COIN_TYPE.test(market.coinType) ||
        !market.coinType.endsWith("::" + market.symbol)
      ) {
        return {
          text: "I couldn’t match one live Blast coin. Try the full coin type or launch ID.",
          buttons: [home],
        };
      }
      const { action, condition } = order;
      const amount = exactDecimal(action.amount);
      const scale = action.kind === "paperBuy" ? 9 : market.decimals;
      if (!amount?.n || amount.scale > scale || unitsAt(amount, scale, "floor") >= 1n << 64n) {
        return {
          text: "Check the amount. Use at most " + scale + " decimal places.",
          buttons: [home],
        };
      }
      return await review(link, tools.store, {
        scope: { venues: ["blast"], symbol: market.symbol, launchId: market.launchId },
        condition,
        action,
      });
    } catch {
      return {
        text: "I couldn’t verify the paper plan. Check /watchlist before trying again.",
        buttons: [home],
      };
    }
  };
}

async function resolve({ catalog, market }: Tools, query: string) {
  if (SUI_OBJECT_ID_PATTERN.test(query)) {
    const current = await market.read(query);
    return current.launchId === query ? current : null;
  }

  const matches = await catalog.find(query);
  const [coin] = matches;
  if (!coin || matches.length !== 1) {
    return null;
  }
  const exact = COIN_TYPE.test(query)
    ? coin.coinType === query
    : coin.symbol.toLowerCase() === query.toLowerCase();
  if (!exact) {
    return null;
  }

  const live = await market.read(coin.launchId);
  return live.launchId === coin.launchId &&
    live.coinType === coin.coinType &&
    live.symbol === coin.symbol
    ? live
    : null;
}

async function autoBuy(store: SignalStore, link: TelegramLink, text: string): Promise<BotReply> {
  const match = /^s:auto:([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})(?::(50|100|200))?$/.exec(text);
  if (!match) {
    return missing;
  }
  const source = await store.get(link, match[1]);
  if (!source || source.id !== match[1]) return missing;
  const condition = autoTrigger(source);
  if (!condition) return missing;

  if (!match[2]) {
    const trigger =
      source.condition.kind === "created"
        ? "Your watch still alerts at creation. The simulation waits for the next Blast trading open after approval, even if the coin was created earlier."
        : "Use the first matching Blast signal. Your watch stays on.";
    return {
      text: [
        "Paper auto-buy · 1 SUI once",
        trigger,
        "",
        "Choose maximum slippage, then review. No funds move.",
      ].join("\n"),
      buttons: [
        [50, 100, 200].map((bps) => button(bps / 100 + "% max", text + ":" + bps)),
        [button("Back to watch", "g:view:" + source.id)],
      ],
    };
  }
  return review(link, store, {
    scope: source.scope,
    condition,
    action: {
      kind: "paperBuy",
      amount: "1",
      slippageBps: Number(match[2]),
      count: 1,
      intervalMinutes: 0,
    },
  });
}
